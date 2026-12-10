/*
 * Copyright Elastic Technologies Inc. and/or licensed to
 * Elastic Technologies Inc. under one or more contributor license
 * agreements. See the NOTICE file distributed with this work for
 * additional information regarding copyright ownership.
 * Elastic Technologies Inc. licenses this file to you under the Apache
 * License, Version 2.0 (the "License"); you may not use this file except
 * in compliance with the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package co.elastic.otel.reactnative

import io.opentelemetry.api.common.AttributeKey
import io.opentelemetry.api.logs.Severity
import io.opentelemetry.sdk.OpenTelemetrySdk
import io.opentelemetry.sdk.logs.SdkLoggerProvider
import io.opentelemetry.sdk.logs.export.SimpleLogRecordProcessor
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class JavaScriptCrashWrapperFilterTest {
    private lateinit var sdk: OpenTelemetrySdk
    private lateinit var logs: InMemoryLogRecordExporter

    @Before
    fun setUp() {
        logs = InMemoryLogRecordExporter()
        sdk = OpenTelemetrySdk.builder()
            .setLoggerProvider(
                SdkLoggerProvider.builder()
                    .addLogRecordProcessor(
                        SimpleLogRecordProcessor.create(logs),
                    )
                    .build(),
            )
            .build()
    }

    @After
    fun tearDown() {
        sdk.close()
    }

    @Test
    fun dropsOnlyTheNativeWrapperOfAJavaScriptCrash() {
        emitCrash(NATIVE_CRASH_SCOPE, JAVASCRIPT_EXCEPTION)
        emitCrash(NATIVE_CRASH_SCOPE, "java.lang.IllegalStateException")
        emitCrash("com.example.other", JAVASCRIPT_EXCEPTION)
        CrashTelemetry { sdk }.recordJavaScriptCrash("TypeError", "boom", "at a:1", 1.0)
        emitCrash(NATIVE_CRASH_SCOPE, "${JAVASCRIPT_EXCEPTION}Subclass")
        sdk.logsBridge.get(NATIVE_CRASH_SCOPE).logRecordBuilder().setBody("ordinary log").emit()

        val records = logs.finishedLogRecordItems
        val exported = InMemoryLogRecordExporter()
        val result = javaScriptCrashWrapperFilter().intercept(exported).export(records)

        assertTrue(result.isSuccess)
        assertEquals(
            listOf(
                NATIVE_CRASH_SCOPE to "java.lang.IllegalStateException",
                "com.example.other" to JAVASCRIPT_EXCEPTION,
                CRASH_INSTRUMENTATION_SCOPE to "TypeError",
                NATIVE_CRASH_SCOPE to "${JAVASCRIPT_EXCEPTION}Subclass",
                NATIVE_CRASH_SCOPE to null,
            ),
            exported.finishedLogRecordItems.map {
                it.instrumentationScopeInfo.name to it.attributes.get(EXCEPTION_TYPE)
            },
        )
        assertEquals(records.drop(1), exported.finishedLogRecordItems)
    }

    @Test
    fun successfullyDropsABatchContainingOnlyTheWrapper() {
        emitCrash(NATIVE_CRASH_SCOPE, JAVASCRIPT_EXCEPTION)
        val exported = InMemoryLogRecordExporter()

        val result = javaScriptCrashWrapperFilter().intercept(exported)
            .export(logs.finishedLogRecordItems)

        assertTrue(result.isSuccess)
        assertTrue(exported.finishedLogRecordItems.isEmpty())
    }

    private fun emitCrash(scope: String, exceptionType: String) {
        sdk.logsBridge.get(scope)
            .logRecordBuilder()
            .setEventName(CRASH_EVENT_NAME)
            .setBody("crash details")
            .setSeverity(Severity.FATAL)
            .setAttribute(EXCEPTION_TYPE, exceptionType)
            .emit()
    }

    private companion object {
        const val NATIVE_CRASH_SCOPE = "co.elastic.otel.android.instrumentation.crash"
        const val JAVASCRIPT_EXCEPTION = "com.facebook.react.common.JavascriptException"
        val EXCEPTION_TYPE: AttributeKey<String> = AttributeKey.stringKey("exception.type")
    }
}
