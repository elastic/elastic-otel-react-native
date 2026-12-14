// Copyright Elastic Technologies Inc. and/or licensed to
// Elastic Technologies Inc. under one or more contributor license
// agreements. See the NOTICE file distributed with this work for
// additional information regarding copyright ownership.
// Elastic Technologies Inc. licenses this file to you under the Apache
// License, Version 2.0 (the "License"); you may not use this file except
// in compliance with the License. You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import Foundation
import OpenTelemetryApi
import OpenTelemetrySdk
import PersistenceExporter
import XCTest

@testable import ElasticOtelReactNativeCore

final class TelemetryTests: XCTestCase {
  private var spanExporter: TestSpanExporter!
  private var logExporter: TestLogExporter!
  private var tracerProvider: TracerProviderSdk!
  private var telemetry: ManualTelemetry!
  private var interactions: InteractionTelemetry!
  private var crashes: CrashTelemetry!

  override func setUp() {
    super.setUp()
    spanExporter = TestSpanExporter()
    logExporter = TestLogExporter()

    tracerProvider = TracerProviderBuilder()
      .add(
        spanProcessor: SimpleSpanProcessor(spanExporter: spanExporter)
      )
      .build()
    let loggerProvider = LoggerProviderBuilder()
      .with(processors: [
        SimpleLogRecordProcessor(logRecordExporter: logExporter)
      ])
      .build()
    OpenTelemetry.registerTracerProvider(tracerProvider: tracerProvider)
    OpenTelemetry.registerLoggerProvider(loggerProvider: loggerProvider)

    telemetry = ManualTelemetry(openTelemetry: { OpenTelemetry.instance })
    interactions = InteractionTelemetry(
      openTelemetry: { OpenTelemetry.instance }
    )
    crashes = CrashTelemetry(openTelemetry: { OpenTelemetry.instance })
  }

  func testRootAndExplicitParentSpansUseNativeRelationships() throws {
    let parentHandle = try telemetry.startSpan(
      name: "parent",
      parentSpanHandle: nil
    )
    let childHandle = try telemetry.startSpan(
      name: "child",
      parentSpanHandle: parentHandle
    )

    try telemetry.endSpan(handle: childHandle)
    try telemetry.endSpan(handle: parentHandle)
    tracerProvider.forceFlush()

    let spans = spanExporter.finished
    let parent = try XCTUnwrap(spans.first { $0.name == "parent" })
    let child = try XCTUnwrap(spans.first { $0.name == "child" })
    XCTAssertNil(parent.parentSpanId)
    XCTAssertEqual(child.traceId, parent.traceId)
    XCTAssertEqual(child.parentSpanId, parent.spanId)
    XCTAssertEqual(
      parent.instrumentationScope.name,
      "@elastic/otel-react-native"
    )
  }

  func testLogsAreIndependentOrCorrelatedByExplicitHandle() throws {
    let handle = try telemetry.startSpan(
      name: "operation",
      parentSpanHandle: nil
    )
    try telemetry.emitLog(
      body: "independent",
      severity: "info",
      spanHandle: nil
    )
    try telemetry.emitLog(
      body: "correlated",
      severity: "warn",
      spanHandle: handle
    )
    try telemetry.endSpan(handle: handle)
    tracerProvider.forceFlush()

    let logs = logExporter.finished
    XCTAssertEqual(logs.count, 2)
    XCTAssertEqual(logs[0].body, .string("independent"))
    XCTAssertEqual(logs[0].severity, .info)
    XCTAssertFalse(logs[0].spanContext?.isValid ?? false)
    XCTAssertEqual(logs[1].body, .string("correlated"))
    XCTAssertEqual(logs[1].severity, .warn)
    XCTAssertTrue(logs[1].spanContext?.isValid ?? false)
    XCTAssertEqual(
      logs[1].spanContext?.traceId,
      spanExporter.finished.first?.traceId
    )
    XCTAssertEqual(
      logs[1].instrumentationScopeInfo.name,
      "@elastic/otel-react-native"
    )
  }

  func testInvalidHandlesProduceNoTelemetry() throws {
    XCTAssertThrowsError(
      try telemetry.startSpan(
        name: "child",
        parentSpanHandle: "span-404"
      )
    )
    XCTAssertThrowsError(
      try telemetry.emitLog(
        body: "body",
        severity: "info",
        spanHandle: "span-404"
      )
    )
    XCTAssertTrue(spanExporter.finished.isEmpty)
    XCTAssertTrue(logExporter.finished.isEmpty)
  }

  func testAnUnavailableOpenTelemetryRejectsEveryCallWithItsError() {
    let notReady: () throws -> OpenTelemetry = { throw NotReady() }
    let telemetry = ManualTelemetry(openTelemetry: notReady)
    let interactions = InteractionTelemetry(openTelemetry: notReady)

    XCTAssertThrowsError(
      try telemetry.startSpan(name: "span", parentSpanHandle: nil)
    ) { XCTAssertTrue($0 is NotReady) }
    XCTAssertThrowsError(
      try telemetry.emitLog(body: "body", severity: "info", spanHandle: nil)
    ) { XCTAssertTrue($0 is NotReady) }
    XCTAssertThrowsError(
      try interactions.recordWidgetClick(
        widgetId: "checkout.submit",
        widgetName: nil,
        timestamp: 1_234
      )
    ) { XCTAssertTrue($0 is NotReady) }
    XCTAssertTrue(spanExporter.finished.isEmpty)
    XCTAssertTrue(logExporter.finished.isEmpty)
  }

  func testWidgetClickEmitsAnEventRecordAtTheSuppliedTimestamp() throws {
    try interactions.recordWidgetClick(
      widgetId: "checkout.submit",
      widgetName: "Submit order",
      timestamp: 1_234
    )

    let record = try XCTUnwrap(
      logExporter.finished.first
    )
    XCTAssertEqual(
      record.instrumentationScopeInfo.name,
      interactionInstrumentationScope
    )
    XCTAssertEqual(record.eventName, widgetClickEventName)
    XCTAssertEqual(
      Set(record.attributes.keys),
      ["otel.event.name", "app.widget.id", "app.widget.name"]
    )
    XCTAssertEqual(
      record.attributes["otel.event.name"],
      .string(widgetClickEventName)
    )
    XCTAssertEqual(
      record.attributes["app.widget.id"],
      .string("checkout.submit")
    )
    XCTAssertEqual(
      record.attributes["app.widget.name"],
      .string("Submit order")
    )
    XCTAssertEqual(
      record.timestamp,
      Date(timeIntervalSince1970: 1.234)
    )
    XCTAssertNil(record.body)
    XCTAssertFalse(record.spanContext?.isValid ?? false)
  }

  func testJavaScriptCrashEmitsTheAgreedRecord() throws {
    XCTAssertTrue(
      crashes.recordJavaScriptCrash(
        type: "TypeError",
        message: "boom",
        stacktrace: "at a:1\nat b:2",
        timestamp: 1_234
      )
    )

    let record = try XCTUnwrap(logExporter.finished.first)
    XCTAssertEqual(logExporter.finished.count, 1)
    XCTAssertEqual(
      record.instrumentationScopeInfo.name,
      crashInstrumentationScope
    )
    XCTAssertEqual(record.eventName, crashEventName)
    XCTAssertEqual(record.severity, .fatal)
    XCTAssertEqual(
      record.attributes,
      [
        "otel.event.name": .string(crashEventName),
        "exception.type": .string("TypeError"),
        "exception.message": .string("boom"),
        "exception.stacktrace": .string("at a:1\nat b:2"),
        "elastic.exception.source": .string("javascript")
      ]
    )
    XCTAssertEqual(record.timestamp, Date(timeIntervalSince1970: 1.234))
    XCTAssertNil(record.body)
    XCTAssertFalse(record.spanContext?.isValid ?? false)
  }

  func testJavaScriptCrashIsOnDiskBeforeReturning() throws {
    try withPersistedLogRecords { storage, crashes, _ in
      XCTAssertTrue(
        crashes.recordJavaScriptCrash(
          type: "Error",
          message: "boom",
          stacktrace: "at app:1",
          timestamp: 1_234
        )
      )

      let records = try persistedLogRecords(in: storage)
      XCTAssertEqual(records.count, 1)
      XCTAssertEqual(records.first?.eventName, "app.crash")
      XCTAssertEqual(
        records.first?.attributes["elastic.exception.source"],
        .string("javascript")
      )
    }
  }

  func testJavaScriptCrashIsOnDiskAfterPendingRecordsAboveTheBatchSizeLimit() throws {
    try withPersistedLogRecords { storage, crashes, loggerProvider in
      let logger = loggerProvider.loggerBuilder(instrumentationScopeName: "app").build()
      for _ in 0..<64 {
        logger.logRecordBuilder()
          .setBody(.string(String(repeating: "x", count: 8 * 1_024)))
          .emit()
      }

      XCTAssertTrue(
        crashes.recordJavaScriptCrash(
          type: "Error",
          message: "boom",
          stacktrace: "at app:1",
          timestamp: 1_234
        )
      )

      XCTAssertEqual(
        try persistedLogRecords(in: storage).map(\.eventName),
        ["app.crash"]
      )
    }
  }

  private func withPersistedLogRecords(
    _ body: (URL, CrashTelemetry, LoggerProvider) throws -> Void
  ) throws {
    let storage = FileManager.default.temporaryDirectory
      .appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(
      at: storage,
      withIntermediateDirectories: true
    )
    defer { try? FileManager.default.removeItem(at: storage) }
    let persistence = PersistenceLogExporterDecorator(
      logRecordExporter: logExporter,
      storageURL: storage,
      exportCondition: { false },
      performancePreset: instrumentationConfiguration().storageConfiguration
    )
    let processor = BatchLogRecordProcessor(
      logRecordExporter: persistence,
      scheduleDelay: 3_600
    )
    let loggerProvider = LoggerProviderBuilder()
      .with(processors: [processor])
      .build()
    OpenTelemetry.registerLoggerProvider(loggerProvider: loggerProvider)
    defer { processor.shutdown() }
    let crashes = CrashTelemetry(
      openTelemetry: { OpenTelemetry.instance },
      flushLogRecords: { _ = processor.forceFlush() }
    )
    try body(storage, crashes, loggerProvider)
  }

  // The persistence exporter stores batches as comma-terminated JSON arrays.
  private func persistedLogRecords(in directory: URL) throws -> [ReadableLogRecord] {
    let files = try FileManager.default.contentsOfDirectory(
      at: directory,
      includingPropertiesForKeys: nil
    )
    return try files.flatMap { file -> [ReadableLogRecord] in
      var data = Data("[".utf8)
      data.append(try Data(contentsOf: file))
      data.append(Data("null]".utf8))
      return try JSONDecoder()
        .decode([[ReadableLogRecord]?].self, from: data)
        .compactMap { $0 }
        .flatMap { $0 }
    }
  }

  func testJavaScriptCrashAcceptsAnEmptyMessageAndStacktrace() {
    XCTAssertTrue(
      crashes.recordJavaScriptCrash(
        type: "Error",
        message: "",
        stacktrace: "",
        timestamp: 1
      )
    )
    XCTAssertEqual(logExporter.finished.count, 1)
  }

  func testJavaScriptCrashReturnsFalseWithoutEmissionForInvalidInput() {
    XCTAssertFalse(
      crashes.recordJavaScriptCrash(
        type: " ",
        message: "m",
        stacktrace: "s",
        timestamp: 1
      )
    )
    XCTAssertFalse(
      crashes.recordJavaScriptCrash(
        type: "Error",
        message: "m",
        stacktrace: "s",
        timestamp: .nan
      )
    )
    XCTAssertFalse(
      crashes.recordJavaScriptCrash(
        type: "Error",
        message: "m",
        stacktrace: "s",
        timestamp: .infinity
      )
    )
    XCTAssertTrue(logExporter.finished.isEmpty)
  }

  func testJavaScriptCrashReturnsFalseWhenTheSdkIsNotReady() {
    let notReady = CrashTelemetry(openTelemetry: { throw NotReady() })

    XCTAssertFalse(
      notReady.recordJavaScriptCrash(
        type: "Error",
        message: "m",
        stacktrace: "s",
        timestamp: 1
      )
    )
    XCTAssertTrue(logExporter.finished.isEmpty)
  }

  func testWidgetScrollEmitsAnEventRecordAtTheSuppliedTimestamp() throws {
    try interactions.recordWidgetScroll(
      widgetId: "forecast.list",
      widgetName: "Forecast",
      timestamp: 1_234
    )

    XCTAssertEqual(logExporter.finished.count, 1)
    let record = try XCTUnwrap(
      logExporter.finished.first
    )
    XCTAssertEqual(
      record.instrumentationScopeInfo.name,
      interactionInstrumentationScope
    )
    XCTAssertEqual(record.eventName, "elastic.app.widget.scroll")
    XCTAssertEqual(
      Set(record.attributes.keys),
      ["otel.event.name", "app.widget.id", "app.widget.name"]
    )
    XCTAssertEqual(
      record.attributes["otel.event.name"],
      .string("elastic.app.widget.scroll")
    )
    XCTAssertEqual(
      record.attributes["app.widget.id"],
      .string("forecast.list")
    )
    XCTAssertEqual(
      record.attributes["app.widget.name"],
      .string("Forecast")
    )
    XCTAssertEqual(
      record.timestamp,
      Date(timeIntervalSince1970: 1.234)
    )
    XCTAssertNil(record.body)
    XCTAssertFalse(record.spanContext?.isValid ?? false)
  }
}

private struct NotReady: Error {}

private final class TestSpanExporter: SpanExporter, @unchecked Sendable {
  private let lock = NSLock()
  private var spans: [SpanData] = []

  var finished: [SpanData] {
    lock.lock()
    defer { lock.unlock() }
    return spans
  }

  func export(
    spans: [SpanData],
    explicitTimeout _: TimeInterval?
  ) -> SpanExporterResultCode {
    lock.lock()
    self.spans.append(contentsOf: spans)
    lock.unlock()
    return .success
  }

  func flush(explicitTimeout _: TimeInterval?) -> SpanExporterResultCode {
    .success
  }

  func shutdown(explicitTimeout _: TimeInterval?) {}
}

private final class TestLogExporter: LogRecordExporter {
  private let lock = NSLock()
  private var records: [ReadableLogRecord] = []

  var finished: [ReadableLogRecord] {
    lock.lock()
    defer { lock.unlock() }
    return records
  }

  func export(
    logRecords: [ReadableLogRecord],
    explicitTimeout _: TimeInterval?
  ) -> ExportResult {
    lock.lock()
    records.append(contentsOf: logRecords)
    lock.unlock()
    return .success
  }

  func shutdown(explicitTimeout _: TimeInterval?) {}

  func forceFlush(explicitTimeout _: TimeInterval?) -> ExportResult {
    .success
  }
}
