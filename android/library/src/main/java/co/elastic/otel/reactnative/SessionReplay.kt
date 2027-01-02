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

import android.view.View
import co.elastic.otel.android.replay.ElasticSessionReplay
import co.elastic.otel.android.replay.ReplayConfiguration
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.ReadableMap
import io.opentelemetry.api.OpenTelemetry
import io.opentelemetry.sdk.OpenTelemetrySdk
import java.util.concurrent.TimeUnit

internal interface ReplayBackend {
    fun configure(configuration: ReplayConfiguration)
    fun setScreenName(screenName: String?)
    fun pause()
    fun resume()
    fun flush()
    fun isRecording(): Boolean
}

internal object ElasticSessionReplayBackend : ReplayBackend {
    override fun configure(configuration: ReplayConfiguration) {
        ElasticSessionReplay.configure(configuration)
    }

    override fun setScreenName(screenName: String?) {
        ElasticSessionReplay.setScreenName(screenName)
    }

    override fun pause() {
        ElasticSessionReplay.pause()
    }

    override fun resume() {
        ElasticSessionReplay.resume()
    }

    override fun flush() {
        ElasticSessionReplay.flush()
    }

    override fun isRecording(): Boolean = ElasticSessionReplay.isRecording()
}

internal object ReactNativeReplayMaskingClasses {
    val TEXT_CLASS_NAMES: List<String> = listOf(
        // RN 0.80+ Fabric <Text> renders via PreparedLayoutTextView (extends ViewGroup, not TextView).
        "com.facebook.react.views.text.PreparedLayoutTextView",
        "com.facebook.react.views.text.ReactTextView",
    )

    val INPUT_CLASS_NAMES: List<String> = listOf(
        "com.facebook.react.views.textinput.ReactEditText",
    )

    val IMAGE_CLASS_NAMES: List<String> = listOf(
        "com.facebook.react.views.image.ReactImageView",
        // react-native-svg renders vector graphics and QR codes via SvgView (: ReactViewGroup).
        "com.horcrux.svg.SvgView",
    )

    val OPAQUE_WEBVIEW_CLASS_NAMES: List<String> = listOf(
        "com.reactnativecommunity.webview.RNCWebView",
    )

    fun resolveViewClass(className: String): Class<out View>? {
        val loader = ReactNativeReplayMaskingClasses::class.java.classLoader
        return try {
            val loaded = Class.forName(className, false, loader)
            if (View::class.java.isAssignableFrom(loaded)) {
                @Suppress("UNCHECKED_CAST")
                loaded as Class<out View>
            } else {
                null
            }
        } catch (_: Throwable) {
            null
        }
    }

    fun resolve(
        maskAllText: Boolean,
        maskAllImages: Boolean,
        maskAllInputs: Boolean,
        userMaskClassNames: List<String>,
        userUnmaskClassNames: List<String>,
        classResolver: (String) -> Class<out View>? = ::resolveViewClass,
    ): Pair<Set<Class<out View>>, Set<Class<out View>>> {
        val userMaskClasses = userMaskClassNames.mapNotNull(classResolver)
        val userUnmaskClasses = userUnmaskClassNames.mapNotNull(classResolver)
        return resolveClasses(
            maskAllText = maskAllText,
            maskAllImages = maskAllImages,
            maskAllInputs = maskAllInputs,
            userMaskClasses = userMaskClasses,
            userUnmaskClasses = userUnmaskClasses,
            classResolver = classResolver,
        )
    }

    fun normalize(
        configuration: ReplayConfiguration,
        classResolver: (String) -> Class<out View>? = ::resolveViewClass,
    ): ReplayConfiguration {
        val (maskViewClasses, unmaskViewClasses) = resolveClasses(
            maskAllText = configuration.maskAllText,
            maskAllImages = configuration.maskAllImages,
            maskAllInputs = configuration.maskAllInputs,
            userMaskClasses = configuration.maskViewClasses,
            userUnmaskClasses = configuration.unmaskViewClasses,
            classResolver = classResolver,
        )
        return configuration.toBuilder()
            .setMaskViewClasses(maskViewClasses)
            .setUnmaskViewClasses(unmaskViewClasses)
            .build()
    }

    private fun resolveClasses(
        maskAllText: Boolean,
        maskAllImages: Boolean,
        maskAllInputs: Boolean,
        userMaskClasses: Collection<Class<out View>>,
        userUnmaskClasses: Collection<Class<out View>>,
        classResolver: (String) -> Class<out View>?,
    ): Pair<Set<Class<out View>>, Set<Class<out View>>> {
        val unmaskClasses = LinkedHashSet(userUnmaskClasses)
        val maskClasses = LinkedHashSet<Class<out View>>()

        // Auto-registered RN classes yield to explicit user unmaskViewClasses because
        // EDOT Android gives maskViewClasses precedence over unmaskViewClasses.
        val flagGatedNames = mutableListOf<String>()
        if (maskAllText) flagGatedNames.addAll(TEXT_CLASS_NAMES)
        if (maskAllInputs) flagGatedNames.addAll(INPUT_CLASS_NAMES)
        if (maskAllImages) flagGatedNames.addAll(IMAGE_CLASS_NAMES)
        for (name in flagGatedNames) {
            classResolver(name)?.let { cls ->
                if (cls !in unmaskClasses) {
                    maskClasses.add(cls)
                }
            }
        }

        for (name in OPAQUE_WEBVIEW_CLASS_NAMES) {
            classResolver(name)?.let { maskClasses.add(it) }
        }
        maskClasses.addAll(userMaskClasses)

        return maskClasses to unmaskClasses
    }
}

internal object ReplayConfigParser {
    private val KNOWN_KEYS = setOf(
        "enabled",
        "sampleRate",
        "maskAllText",
        "maskAllImages",
        "maskAllInputs",
        "maskViewClasses",
        "unmaskViewClasses",
        "frameRate",
        "scale",
        "videoBitRate",
        "segmentDurationMs",
        "maxChunkBytes",
    )

    fun parse(
        options: ReadableMap,
        classResolver: (String) -> Class<out View>? = ReactNativeReplayMaskingClasses::resolveViewClass,
    ): ReplayConfiguration = parse(options.toHashMap(), classResolver)

    fun parse(
        options: Map<String, Any?>,
        classResolver: (String) -> Class<out View>? = ReactNativeReplayMaskingClasses::resolveViewClass,
    ): ReplayConfiguration {
        for (key in options.keys) {
            if (key !in KNOWN_KEYS) {
                throw BootstrapException("Replay options contain the unknown key $key.")
            }
        }

        val enabled = optionalBoolean(options, "enabled") ?: false
        val sampleRate = optionalFiniteDouble(options, "sampleRate")
            ?: ReplayConfiguration.DEFAULT_SAMPLE_RATE
        val maskAllText = optionalBoolean(options, "maskAllText") ?: true
        val maskAllImages = optionalBoolean(options, "maskAllImages") ?: true
        val maskAllInputs = optionalBoolean(options, "maskAllInputs") ?: true
        val userMaskClassNames = optionalClassNameList(options, "maskViewClasses")
        val userUnmaskClassNames = optionalClassNameList(options, "unmaskViewClasses")
        val frameRate = optionalInt(options, "frameRate")
            ?: ReplayConfiguration.DEFAULT_FRAME_RATE
        val scale = optionalFiniteDouble(options, "scale")?.toFloat()
            ?: ReplayConfiguration.DEFAULT_SCALE
        val videoBitRate = optionalInt(options, "videoBitRate")
            ?: ReplayConfiguration.DEFAULT_VIDEO_BIT_RATE
        val segmentDurationMs = optionalLong(options, "segmentDurationMs")
            ?: ReplayConfiguration.DEFAULT_SEGMENT_DURATION_MS
        val maxChunkBytes = optionalInt(options, "maxChunkBytes")
            ?: ReplayConfiguration.DEFAULT_MAX_CHUNK_BYTES

        val (maskViewClasses, unmaskViewClasses) = ReactNativeReplayMaskingClasses.resolve(
            maskAllText = maskAllText,
            maskAllImages = maskAllImages,
            maskAllInputs = maskAllInputs,
            userMaskClassNames = userMaskClassNames,
            userUnmaskClassNames = userUnmaskClassNames,
            classResolver = classResolver,
        )

        return try {
            ReplayConfiguration.builder()
                .setEnabled(enabled)
                .setFrameRate(frameRate)
                .setScale(scale)
                .setVideoBitRate(videoBitRate)
                .setSegmentDurationMs(segmentDurationMs)
                .setMaskAllText(maskAllText)
                .setMaskAllImages(maskAllImages)
                .setMaskAllInputs(maskAllInputs)
                .setSampleRate(sampleRate)
                .setMaxChunkBytes(maxChunkBytes)
                .setMaskViewClasses(maskViewClasses)
                .setUnmaskViewClasses(unmaskViewClasses)
                .build()
        } catch (exception: IllegalArgumentException) {
            throw BootstrapException(exception.message ?: "Invalid replay configuration.")
        }
    }

    private fun optionalBoolean(options: Map<String, Any?>, key: String): Boolean? {
        if (key !in options || options[key] == null) {
            return null
        }
        return options[key] as? Boolean
            ?: throw BootstrapException("Replay option $key must be a boolean.")
    }

    private fun optionalClassNameList(options: Map<String, Any?>, key: String): List<String> {
        if (key !in options || options[key] == null) {
            return emptyList()
        }
        val rawList: List<*> = when (val value = options[key]) {
            is List<*> -> value
            is ReadableArray -> value.toArrayList()
            else -> throw BootstrapException(
                "Replay option $key must be an array of non-blank class names.",
            )
        }
        val result = ArrayList<String>(rawList.size)
        for (entry in rawList) {
            val name = entry as? String
            if (name == null || name.isBlank()) {
                throw BootstrapException(
                    "Replay option $key must contain only non-blank class names.",
                )
            }
            result.add(name.trim())
        }
        return result
    }

    private fun optionalFiniteDouble(options: Map<String, Any?>, key: String): Double? {
        if (key !in options || options[key] == null) {
            return null
        }
        val number = options[key] as? Number
            ?: throw BootstrapException("Replay option $key must be a number.")
        val value = number.toDouble()
        if (!value.isFinite()) {
            throw BootstrapException("Replay option $key must be a finite number.")
        }
        return value
    }

    private fun optionalInt(options: Map<String, Any?>, key: String): Int? {
        val value = optionalFiniteDouble(options, key) ?: return null
        if (value % 1.0 != 0.0 || value < Int.MIN_VALUE || value > Int.MAX_VALUE) {
            throw BootstrapException("Replay option $key must be an integer.")
        }
        return value.toInt()
    }

    private fun optionalLong(options: Map<String, Any?>, key: String): Long? {
        val value = optionalFiniteDouble(options, key) ?: return null
        if (value % 1.0 != 0.0 || value < Long.MIN_VALUE.toDouble() || value > Long.MAX_VALUE.toDouble()) {
            throw BootstrapException("Replay option $key must be an integer.")
        }
        return value.toLong()
    }
}

internal class SessionReplay(
    private val openTelemetry: () -> OpenTelemetry,
    private val backend: ReplayBackend = ElasticSessionReplayBackend,
    private val classResolver: (String) -> Class<out View>? = ReactNativeReplayMaskingClasses::resolveViewClass,
) {
    fun configure(options: ReadableMap): ReplayConfiguration {
        openTelemetry()
        val configuration = ReplayConfigParser.parse(options, classResolver)
        backend.configure(configuration)
        return configuration
    }

    fun configure(options: Map<String, Any?>): ReplayConfiguration {
        openTelemetry()
        val configuration = ReplayConfigParser.parse(options, classResolver)
        backend.configure(configuration)
        return configuration
    }

    fun setScreenName(screenName: String?) {
        openTelemetry()
        if (screenName != null && screenName.isBlank()) {
            throw BootstrapException("A screen name must not be blank.")
        }
        backend.setScreenName(screenName)
    }

    fun pause() {
        openTelemetry()
        backend.pause()
    }

    fun resume() {
        openTelemetry()
        backend.resume()
    }

    fun flush() {
        openTelemetry()
        backend.flush()
    }

    fun isRecording(): Boolean {
        openTelemetry()
        return backend.isRecording()
    }

    fun triggerErrorReplay(): Boolean {
        val otel = openTelemetry()
        if (!backend.isRecording()) {
            return false
        }
        backend.flush()
        forceFlushLogs(otel)
        return true
    }

    // Never throw on the fatal JS crash path so replay flush cannot disrupt crash reporting.
    fun triggerErrorReplaySafely(): Boolean {
        return try {
            triggerErrorReplay()
        } catch (_: Throwable) {
            false
        }
    }

    private fun forceFlushLogs(otel: OpenTelemetry) {
        try {
            val sdk = otel as? OpenTelemetrySdk ?: return
            sdk.sdkLoggerProvider.forceFlush().join(FLUSH_TIMEOUT_MS, TimeUnit.MILLISECONDS)
        } catch (_: Throwable) {
            // Best-effort flush; do not fail caller if the exporter is busy.
        }
    }

    companion object {
        private const val FLUSH_TIMEOUT_MS = 2_000L
    }
}
