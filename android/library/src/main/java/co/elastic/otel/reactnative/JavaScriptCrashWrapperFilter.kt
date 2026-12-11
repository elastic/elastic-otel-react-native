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

import co.elastic.otel.android.interceptor.Interceptor
import io.opentelemetry.api.common.AttributeKey
import io.opentelemetry.sdk.common.CompletableResultCode
import io.opentelemetry.sdk.logs.data.LogRecordData
import io.opentelemetry.sdk.logs.export.LogRecordExporter

private const val NATIVE_CRASH_INSTRUMENTATION_SCOPE = "co.elastic.otel.android.instrumentation.crash"
private const val JAVASCRIPT_EXCEPTION_TYPE = "com.facebook.react.common.JavascriptException"
private val EXCEPTION_TYPE = AttributeKey.stringKey("exception.type")

// React Native rethrows an uncaught JavaScript exception as a native
// JavascriptException, which EDOT Android records as a second crash. The
// record the bridge creates from JavaScript is the one crash record.
internal fun javaScriptCrashWrapperFilter(): Interceptor<LogRecordExporter> =
    Interceptor { exporter -> JavaScriptCrashWrapperFilteringExporter(exporter) }

private class JavaScriptCrashWrapperFilteringExporter(
    private val delegate: LogRecordExporter,
) : LogRecordExporter {
    override fun export(logs: Collection<LogRecordData>): CompletableResultCode {
        val kept = logs.filterNot(::isJavaScriptCrashWrapper)
        if (kept.isEmpty()) {
            return CompletableResultCode.ofSuccess()
        }
        return delegate.export(kept)
    }

    override fun flush(): CompletableResultCode = delegate.flush()

    override fun shutdown(): CompletableResultCode = delegate.shutdown()
}

private fun isJavaScriptCrashWrapper(log: LogRecordData): Boolean =
    log.instrumentationScopeInfo.name == NATIVE_CRASH_INSTRUMENTATION_SCOPE &&
        log.attributes.get(EXCEPTION_TYPE) == JAVASCRIPT_EXCEPTION_TYPE
