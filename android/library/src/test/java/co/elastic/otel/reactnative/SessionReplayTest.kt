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

import android.content.Context
import android.view.SurfaceView
import android.view.TextureView
import android.view.View
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.TextView
import co.elastic.otel.android.instrumentation.replay.R as ReplayR
import co.elastic.otel.android.replay.ElasticSessionReplay
import co.elastic.otel.android.replay.ReplayConfiguration
import com.facebook.react.bridge.BridgeReactContext
import com.facebook.react.bridge.JavaOnlyArray
import com.facebook.react.bridge.JavaOnlyMap
import com.facebook.react.internal.featureflags.ReactNativeFeatureFlagsForTests
import com.facebook.react.uimanager.DisplayMetricsHolder
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.views.image.ReactImageView
import com.facebook.react.views.text.ReactTextView
import com.facebook.react.views.textinput.ReactEditText
import io.opentelemetry.api.OpenTelemetry
import io.opentelemetry.context.Context as OtelContext
import io.opentelemetry.sdk.OpenTelemetrySdk
import io.opentelemetry.sdk.common.CompletableResultCode
import io.opentelemetry.sdk.logs.LogRecordProcessor
import io.opentelemetry.sdk.logs.ReadWriteLogRecord
import io.opentelemetry.sdk.logs.SdkLoggerProvider
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

private class FakeReplayBackend : ReplayBackend {
    val configured = mutableListOf<ReplayConfiguration>()
    val screenNames = mutableListOf<String?>()
    var pauseCount = 0
    var resumeCount = 0
    var flushCount = 0
    var recording = false

    override fun configure(configuration: ReplayConfiguration) {
        configured += configuration
    }

    override fun setScreenName(screenName: String?) {
        screenNames += screenName
    }

    override fun pause() {
        pauseCount += 1
    }

    override fun resume() {
        resumeCount += 1
    }

    override fun flush() {
        flushCount += 1
    }

    override fun isRecording(): Boolean = recording
}

private class CustomSensitiveView(context: Context) : View(context)
private class CustomPublicView(context: Context) : View(context)
private class FakeRncWebView(context: Context) : WebView(context)
private class FakeSvgView(context: Context) : FrameLayout(context)

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [26])
class SessionReplayTest {
    @Before
    fun setUpReactNativeFeatureFlags() {
        ReactNativeFeatureFlagsForTests.setUp()
        DisplayMetricsHolder.initDisplayMetricsIfNotInitialized(RuntimeEnvironment.getApplication())
    }

    @After
    fun resetGlobalReplayConfig() {
        ElasticSessionReplay.configure(ReplayConfiguration.disabled())
    }

    @Test
    fun emptyOptionsDefaultToDisabledAndAutoRegisterRnFabricAndPaperClasses() {
        val parsed = ReplayConfigParser.parse(emptyMap())
        val preparedLayoutTextViewClass = ReactNativeReplayMaskingClasses.resolveViewClass(
            "com.facebook.react.views.text.PreparedLayoutTextView",
        )
        assertNotNull(
            "PreparedLayoutTextView must resolve on the RN 0.80+ Android classpath",
            preparedLayoutTextViewClass,
        )

        val expectedMaskClasses = setOf(
            preparedLayoutTextViewClass!!,
            ReactTextView::class.java,
            ReactEditText::class.java,
            ReactImageView::class.java,
        )
        assertEquals(
            ReplayConfiguration.builder()
                .setEnabled(false)
                .setFrameRate(ReplayConfiguration.DEFAULT_FRAME_RATE)
                .setScale(ReplayConfiguration.DEFAULT_SCALE)
                .setVideoBitRate(ReplayConfiguration.DEFAULT_VIDEO_BIT_RATE)
                .setSegmentDurationMs(ReplayConfiguration.DEFAULT_SEGMENT_DURATION_MS)
                .setMaskAllText(true)
                .setMaskAllImages(true)
                .setMaskAllInputs(true)
                .setSampleRate(ReplayConfiguration.DEFAULT_SAMPLE_RATE)
                .setMaxChunkBytes(ReplayConfiguration.DEFAULT_MAX_CHUNK_BYTES)
                .setMaskViewClasses(expectedMaskClasses)
                .setUnmaskViewClasses(emptySet())
                .build(),
            parsed,
        )
    }

    @Test
    fun autoRegisteredRnClassesRespectMaskAllFlagsAndMergeUserOverrides() {
        val resolver: (String) -> Class<out View>? = { name ->
            when (name) {
                "com.reactnativecommunity.webview.RNCWebView" -> FakeRncWebView::class.java
                "com.horcrux.svg.SvgView" -> FakeSvgView::class.java
                "com.example.CustomSensitiveView" -> CustomSensitiveView::class.java
                "com.example.CustomPublicView" -> CustomPublicView::class.java
                else -> ReactNativeReplayMaskingClasses.resolveViewClass(name)
            }
        }
        val preparedLayoutTextViewClass =
            ReactNativeReplayMaskingClasses.resolveViewClass(
                "com.facebook.react.views.text.PreparedLayoutTextView",
            )!!

        val allOff = ReplayConfigParser.parse(
            mapOf(
                "enabled" to true,
                "maskAllText" to false,
                "maskAllImages" to false,
                "maskAllInputs" to false,
                "maskViewClasses" to listOf("com.example.CustomSensitiveView", "IOSOnlyUIView"),
                "unmaskViewClasses" to listOf("com.example.CustomPublicView"),
            ),
            classResolver = resolver,
        )
        assertEquals(
            setOf(FakeRncWebView::class.java, CustomSensitiveView::class.java),
            allOff.maskViewClasses,
        )
        assertFalse(allOff.maskViewClasses.contains(FakeSvgView::class.java))
        assertEquals(setOf(CustomPublicView::class.java), allOff.unmaskViewClasses)

        val imagesOn = ReplayConfigParser.parse(
            mapOf(
                "enabled" to true,
                "maskAllText" to false,
                "maskAllImages" to true,
                "maskAllInputs" to false,
            ),
            classResolver = resolver,
        )
        assertEquals(
            setOf(ReactImageView::class.java, FakeSvgView::class.java, FakeRncWebView::class.java),
            imagesOn.maskViewClasses,
        )

        val svgUnmasked = ReplayConfigParser.parse(
            mapOf(
                "enabled" to true,
                "maskAllText" to false,
                "maskAllImages" to true,
                "maskAllInputs" to false,
                "unmaskViewClasses" to listOf("com.horcrux.svg.SvgView"),
            ),
            classResolver = resolver,
        )
        assertEquals(
            setOf(ReactImageView::class.java, FakeRncWebView::class.java),
            svgUnmasked.maskViewClasses,
        )
        assertEquals(setOf(FakeSvgView::class.java), svgUnmasked.unmaskViewClasses)

        val selective = ReplayConfigParser.parse(
            mapOf(
                "enabled" to true,
                "maskAllText" to true,
                "maskAllImages" to false,
                "maskAllInputs" to true,
                "unmaskViewClasses" to listOf("com.facebook.react.views.text.ReactTextView"),
            ),
            classResolver = resolver,
        )
        assertEquals(
            setOf(
                preparedLayoutTextViewClass,
                ReactEditText::class.java,
                FakeRncWebView::class.java,
            ),
            selective.maskViewClasses,
        )
        assertEquals(setOf(ReactTextView::class.java), selective.unmaskViewClasses)
    }

    @Test
    fun fullOptionsMapToReplayConfigurationBuilder() {
        val options = JavaOnlyMap.of(
            "enabled", true,
            "sampleRate", 0.5,
            "maskAllText", false,
            "maskAllImages", false,
            "maskAllInputs", false,
            "maskViewClasses", JavaOnlyArray.of(CustomSensitiveView::class.java.name),
            "unmaskViewClasses", JavaOnlyArray.of(CustomPublicView::class.java.name),
            "frameRate", 2.0,
            "scale", 0.75,
            "videoBitRate", 120_000.0,
            "segmentDurationMs", 3_000.0,
            "maxChunkBytes", 65_536.0,
        )
        val backend = FakeReplayBackend()
        val replay = SessionReplay(openTelemetry = { OpenTelemetry.noop() }, backend = backend)

        val config = replay.configure(options)

        assertEquals(
            ReplayConfiguration.builder()
                .setEnabled(true)
                .setFrameRate(2)
                .setScale(0.75f)
                .setVideoBitRate(120_000)
                .setSegmentDurationMs(3_000L)
                .setMaskAllText(false)
                .setMaskAllImages(false)
                .setMaskAllInputs(false)
                .setSampleRate(0.5)
                .setMaxChunkBytes(65_536)
                .setMaskViewClasses(setOf(CustomSensitiveView::class.java))
                .setUnmaskViewClasses(setOf(CustomPublicView::class.java))
                .build(),
            config,
        )
        assertEquals(listOf(config), backend.configured)
    }

    @Test
    fun invalidAndUnsupportedOptionsAreRejectedBeforeReachingBackend() {
        val backend = FakeReplayBackend()
        val replay = SessionReplay(openTelemetry = { OpenTelemetry.noop() }, backend = backend)
        val invalidInputs = listOf<Map<String, Any?>>(
            mapOf("unknown" to true),
            mapOf("format" to "mp4/h264"),
            mapOf("webpQuality" to 40.0),
            mapOf("errorSampleRate" to 0.5),
            mapOf("errorBufferDurationMs" to 30_000.0),
            mapOf("idleTimeoutSeconds" to 120.0),
            mapOf("enabled" to "yes"),
            mapOf("maskAllText" to 1),
            mapOf("maskAllImages" to "no"),
            mapOf("maskAllInputs" to "no"),
            mapOf("maskViewClasses" to "com.example.NotAList"),
            mapOf("maskViewClasses" to listOf(123)),
            mapOf("maskViewClasses" to listOf("   ")),
            mapOf("unmaskViewClasses" to 42),
            mapOf("unmaskViewClasses" to listOf("")),
            mapOf("sampleRate" to -0.1),
            mapOf("sampleRate" to 1.1),
            mapOf("sampleRate" to Double.NaN),
            mapOf("frameRate" to 0.0),
            mapOf("frameRate" to 1.5),
            mapOf("frameRate" to 6.0),
            mapOf("scale" to 0.05),
            mapOf("scale" to 1.5),
            mapOf("videoBitRate" to 0.0),
            mapOf("segmentDurationMs" to 500.0),
            mapOf("maxChunkBytes" to 512.0),
        )

        invalidInputs.forEach { input ->
            assertThrows(input.toString(), BootstrapException::class.java) {
                replay.configure(input)
            }
        }
        assertTrue(backend.configured.isEmpty())
    }

    @Test
    fun bootstrapValidatorNormalizesOptionalReplayConfigurationWithRnMaskingClasses() {
        val preparedLayoutTextViewClass = ReactNativeReplayMaskingClasses.resolveViewClass(
            "com.facebook.react.views.text.PreparedLayoutTextView",
        )!!
        val replayConfig = ReplayConfiguration.builder()
            .setEnabled(true)
            .setSampleRate(0.5)
            .setMaskAllText(true)
            .setMaskAllImages(true)
            .setMaskAllInputs(true)
            .setMaskViewClasses(setOf(CustomSensitiveView::class.java))
            .setUnmaskViewClasses(setOf(ReactTextView::class.java, CustomPublicView::class.java))
            .build()
        val validated = BootstrapValidator.validate(
            BootstrapConfiguration(
                exportUrl = "https://ingest.example.com",
                resourceAttributes = mapOf("service.name" to "fixture"),
                replay = replayConfig,
            ),
        )

        val normalized = validated.replay!!
        assertTrue(normalized.enabled)
        assertEquals(0.5, normalized.sampleRate, 0.0)
        assertEquals(
            setOf(
                preparedLayoutTextViewClass,
                ReactEditText::class.java,
                ReactImageView::class.java,
                CustomSensitiveView::class.java,
            ),
            normalized.maskViewClasses,
        )
        assertEquals(
            setOf(ReactTextView::class.java, CustomPublicView::class.java),
            normalized.unmaskViewClasses,
        )
    }

    @Test
    fun screenNamesForwardNonBlankStringsAndNullAndRejectBlanks() {
        val backend = FakeReplayBackend()
        val replay = SessionReplay(openTelemetry = { OpenTelemetry.noop() }, backend = backend)

        replay.setScreenName("CheckoutScreen")
        replay.setScreenName(null)
        assertThrows(BootstrapException::class.java) { replay.setScreenName("   ") }

        assertEquals(listOf("CheckoutScreen", null), backend.screenNames)
    }

    @Test
    fun lifecycleAndErrorReplayForwardToBackend() {
        var logFlushCount = 0
        val countingProcessor = object : LogRecordProcessor {
            override fun onEmit(context: OtelContext, logRecord: ReadWriteLogRecord) = Unit

            override fun forceFlush(): CompletableResultCode {
                logFlushCount += 1
                return CompletableResultCode.ofSuccess()
            }
        }
        val otelSdk = OpenTelemetrySdk.builder()
            .setLoggerProvider(SdkLoggerProvider.builder().addLogRecordProcessor(countingProcessor).build())
            .build()
        val backend = FakeReplayBackend()
        val replay = SessionReplay(openTelemetry = { otelSdk }, backend = backend)

        replay.pause()
        replay.resume()
        replay.flush()
        assertFalse(replay.isRecording())
        assertFalse(replay.triggerErrorReplay())
        assertEquals(1, backend.flushCount)
        assertEquals(0, logFlushCount)

        backend.recording = true
        assertTrue(replay.isRecording())
        assertTrue(replay.triggerErrorReplay())

        assertEquals(1, backend.pauseCount)
        assertEquals(1, backend.resumeCount)
        assertEquals(2, backend.flushCount)
        assertEquals(1, logFlushCount)
    }

    @Test
    fun uninitializedAgentRejectsDirectCallsAndTriggerSafelyReturnsFalse() {
        val backend = FakeReplayBackend()
        val replay = SessionReplay(
            openTelemetry = { throw BootstrapException("not ready") },
            backend = backend,
        )

        assertThrows(BootstrapException::class.java) { replay.configure(mapOf("enabled" to true)) }
        assertThrows(BootstrapException::class.java) { replay.setScreenName("Home") }
        assertThrows(BootstrapException::class.java) { replay.pause() }
        assertThrows(BootstrapException::class.java) { replay.resume() }
        assertThrows(BootstrapException::class.java) { replay.flush() }
        assertThrows(BootstrapException::class.java) { replay.isRecording() }
        assertThrows(BootstrapException::class.java) { replay.triggerErrorReplay() }
        assertFalse(replay.triggerErrorReplaySafely())
        assertEquals(0, backend.flushCount)
    }

    @Test
    fun defaultBackendConfiguresElasticSessionReplay() {
        val replay = SessionReplay(openTelemetry = { OpenTelemetry.noop() })
        replay.configure(
            mapOf(
                "enabled" to true,
                "sampleRate" to 0.75,
                "maskAllText" to true,
                "maskAllImages" to false,
            ),
        )

        val applied = ElasticSessionReplay.getConfiguration()
        assertTrue(applied.enabled)
        assertEquals(0.75, applied.sampleRate, 0.0)
        assertTrue(applied.maskAllText)
        assertFalse(applied.maskAllImages)
        assertTrue(applied.maskAllInputs)
        assertTrue(applied.maskViewClasses.contains(ReactTextView::class.java))
        assertFalse(applied.maskViewClasses.contains(ReactImageView::class.java))
    }

    @Test
    fun packageRegistersDedicatedMaskAndUnmaskViewManagers() {
        val reactContext = BridgeReactContext(RuntimeEnvironment.getApplication())
        val managers = ElasticOtelReactNativePackage().createViewManagers(reactContext)

        assertEquals(
            listOf(
                ElasticReplayMaskViewManager.REACT_CLASS,
                ElasticReplayUnmaskViewManager.REACT_CLASS,
            ),
            managers.map { it.name },
        )
    }

    @Test
    fun nativeWrapperViewsApplyKeyedSdkTagsWithoutOverloadingTestId() {
        val appContext = RuntimeEnvironment.getApplication()
        val reactContext = BridgeReactContext(appContext)
        val themedContext = ThemedReactContext(reactContext, appContext, null, -1)

        val maskManager = ElasticReplayMaskViewManager()
        val maskView = maskManager.createViewInstance(themedContext)
        maskManager.setTestId(maskView, "iban-card")

        assertEquals(
            ElasticSessionReplay.MASK_VIEW_TAG,
            maskView.getTag(ReplayR.id.elastic_replay_mask_tag),
        )
        assertEquals("iban-card", maskView.tag)

        val unmaskManager = ElasticReplayUnmaskViewManager()
        val unmaskView = unmaskManager.createViewInstance(themedContext)
        unmaskManager.setTestId(unmaskView, "public-header")

        assertEquals(
            ElasticSessionReplay.UNMASK_VIEW_TAG,
            unmaskView.getTag(ReplayR.id.elastic_replay_mask_tag),
        )
        assertEquals("public-header", unmaskView.tag)
    }

    @Test
    @Config(sdk = [28])
    fun unmaskWrapperPropagatesDirectTagSkipsOpaqueAndNestedMaskAndCleansUpOnRecycle() {
        val appContext = RuntimeEnvironment.getApplication()
        val reactContext = BridgeReactContext(appContext)
        val themedContext = ThemedReactContext(reactContext, appContext, null, -1)

        val unmaskManager = ElasticReplayUnmaskViewManager()
        val unmaskView = unmaskManager.createViewInstance(themedContext) as ElasticReplayUnmaskView

        val publicContainer = FrameLayout(appContext)
        val publicText = TextView(appContext).apply { text = "Public Header" }
        publicContainer.addView(publicText)

        val nestedMask = ElasticReplayMaskView(appContext)
        val secretText = TextView(appContext).apply { text = "IBAN DE89" }
        nestedMask.addView(secretText)

        val webView = WebView(appContext)
        val surfaceView = SurfaceView(appContext)
        val textureView = TextureView(appContext)

        unmaskView.addView(publicContainer)
        unmaskView.addView(nestedMask)
        unmaskView.addView(webView)
        unmaskView.addView(surfaceView)
        unmaskView.addView(textureView)
        unmaskView.syncDescendantUnmaskTags()

        assertEquals(
            ElasticSessionReplay.UNMASK_VIEW_TAG,
            publicText.getTag(ReplayR.id.elastic_replay_mask_tag),
        )
        assertEquals(
            ElasticSessionReplay.MASK_VIEW_TAG,
            nestedMask.getTag(ReplayR.id.elastic_replay_mask_tag),
        )
        assertNull(secretText.getTag(ReplayR.id.elastic_replay_mask_tag))
        assertNull(webView.getTag(ReplayR.id.elastic_replay_mask_tag))
        assertNull(surfaceView.getTag(ReplayR.id.elastic_replay_mask_tag))
        assertNull(textureView.getTag(ReplayR.id.elastic_replay_mask_tag))

        unmaskView.removeView(publicContainer)
        assertNull(publicText.getTag(ReplayR.id.elastic_replay_mask_tag))
        assertNull(publicText.getTag(R.id.elastic_rn_propagated_unmask_tag))

        unmaskView.addView(publicContainer)
        unmaskView.syncDescendantUnmaskTags()
        assertEquals(
            ElasticSessionReplay.UNMASK_VIEW_TAG,
            publicText.getTag(ReplayR.id.elastic_replay_mask_tag),
        )

        unmaskManager.onDropViewInstance(unmaskView)
        assertNull(publicText.getTag(ReplayR.id.elastic_replay_mask_tag))

        // Fabric detaches children before recycling the container itself.
        unmaskView.removeAllViews()
        val recycled = unmaskManager.prepareToRecycleView(themedContext, unmaskView)
        assertNotNull(recycled)
        assertEquals(
            ElasticSessionReplay.UNMASK_VIEW_TAG,
            recycled!!.getTag(ReplayR.id.elastic_replay_mask_tag),
        )
    }
}
