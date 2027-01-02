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
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.webkit.WebView
import co.elastic.otel.android.instrumentation.replay.R as ReplayR
import co.elastic.otel.android.replay.ElasticSessionReplay
import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.views.view.ReactViewGroup
import com.facebook.react.views.view.ReactViewManager
import java.util.Collections
import java.util.WeakHashMap

/**
 * Wrapper view that marks its subtree as masked via EDOT Android's keyed tag API
 * without overwriting `testID` / `view.tag`.
 */
class ElasticReplayMaskView(context: Context?) : ReactViewGroup(context) {
    init {
        ElasticSessionReplay.maskView(this)
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        ElasticSessionReplay.maskView(this)
    }
}

/**
 * Wrapper view that opts its subtree out of automatic replay masking without overwriting
 * `testID` / `view.tag`.
 *
 * Because `maskViewClasses` (including RN classes such as `PreparedLayoutTextView`) requires a
 * direct `UNMASK` tag on the matched view, this container propagates keyed `UNMASK` tags to
 * non-opaque, non-masked descendants and clears them on removal, detach, or view recycling.
 */
class ElasticReplayUnmaskView(context: Context?) : ReactViewGroup(context) {
    private val propagatedViews: MutableSet<View> =
        Collections.newSetFromMap(WeakHashMap())
    private var globalLayoutListener: ViewTreeObserver.OnGlobalLayoutListener? = null

    init {
        ElasticSessionReplay.unmaskView(this)
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        ElasticSessionReplay.unmaskView(this)
        syncDescendantUnmaskTags()
        if (globalLayoutListener == null) {
            val listener = ViewTreeObserver.OnGlobalLayoutListener {
                syncDescendantUnmaskTags()
            }
            globalLayoutListener = listener
            viewTreeObserver.addOnGlobalLayoutListener(listener)
        }
    }

    override fun onDetachedFromWindow() {
        globalLayoutListener?.let { listener ->
            if (viewTreeObserver.isAlive) {
                viewTreeObserver.removeOnGlobalLayoutListener(listener)
            }
        }
        globalLayoutListener = null
        clearAllPropagatedUnmaskTags()
        super.onDetachedFromWindow()
    }

    override fun onViewAdded(child: View) {
        super.onViewAdded(child)
        propagateUnmaskToSubtree(child)
    }

    override fun onViewRemoved(child: View) {
        clearPropagatedUnmaskSubtree(child)
        super.onViewRemoved(child)
    }

    override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
        super.onLayout(changed, left, top, right, bottom)
        syncDescendantUnmaskTags()
    }

    internal fun syncDescendantUnmaskTags() {
        // Clear any previously tagged view reparented out of this wrapper.
        val iterator = propagatedViews.iterator()
        while (iterator.hasNext()) {
            val tracked = iterator.next()
            if (!isDescendant(tracked)) {
                clearPropagatedUnmaskTag(tracked)
                iterator.remove()
            }
        }
        for (i in 0 until childCount) {
            propagateUnmaskToSubtree(getChildAt(i))
        }
    }

    internal fun clearAllPropagatedUnmaskTags() {
        val snapshot = ArrayList(propagatedViews)
        propagatedViews.clear()
        for (view in snapshot) {
            clearPropagatedUnmaskTag(view)
        }
        for (i in 0 until childCount) {
            clearPropagatedUnmaskSubtree(getChildAt(i))
        }
    }

    private fun propagateUnmaskToSubtree(view: View) {
        // Nested <ReplayMask> (or any explicit MASK tag) always wins and stops propagation.
        if (view is ElasticReplayMaskView || isExplicitlyMasked(view)) {
            return
        }
        // Opaque surfaces require a direct tag on the view itself and must not be silently unmasked.
        if (!isOpaqueSurface(view)) {
            val existing = view.getTag(ReplayR.id.elastic_replay_mask_tag)
            if (existing == null) {
                ElasticSessionReplay.unmaskView(view)
                view.setTag(R.id.elastic_rn_propagated_unmask_tag, true)
                view.addOnAttachStateChangeListener(DETACH_CLEANUP_LISTENER)
                propagatedViews.add(view)
            } else if (view.getTag(R.id.elastic_rn_propagated_unmask_tag) == true) {
                propagatedViews.add(view)
            }
        }
        if (view is ViewGroup) {
            for (i in 0 until view.childCount) {
                propagateUnmaskToSubtree(view.getChildAt(i))
            }
        }
    }

    private fun clearPropagatedUnmaskSubtree(view: View) {
        clearPropagatedUnmaskTag(view)
        propagatedViews.remove(view)
        if (view is ViewGroup) {
            for (i in 0 until view.childCount) {
                clearPropagatedUnmaskSubtree(view.getChildAt(i))
            }
        }
    }

    private fun isDescendant(candidate: View): Boolean {
        var current = candidate.parent
        while (current != null) {
            if (current === this) {
                return true
            }
            current = current.parent
        }
        return false
    }

    companion object {
        private val DETACH_CLEANUP_LISTENER = object : OnAttachStateChangeListener {
            override fun onViewAttachedToWindow(v: View) = Unit

            override fun onViewDetachedFromWindow(v: View) {
                clearPropagatedUnmaskTag(v)
            }
        }

        private fun isExplicitlyMasked(view: View): Boolean {
            return view.getTag(ReplayR.id.elastic_replay_mask_tag) == ElasticSessionReplay.MASK_VIEW_TAG ||
                view.tag == ElasticSessionReplay.MASK_VIEW_TAG
        }

        private fun isOpaqueSurface(view: View): Boolean {
            return view is WebView || view is SurfaceView || view is TextureView
        }

        internal fun clearPropagatedUnmaskTag(view: View) {
            if (view.getTag(R.id.elastic_rn_propagated_unmask_tag) == true) {
                view.setTag(R.id.elastic_rn_propagated_unmask_tag, null)
                if (view.getTag(ReplayR.id.elastic_replay_mask_tag) == ElasticSessionReplay.UNMASK_VIEW_TAG) {
                    view.setTag(ReplayR.id.elastic_replay_mask_tag, null)
                }
                view.removeOnAttachStateChangeListener(DETACH_CLEANUP_LISTENER)
            }
        }
    }
}

@ReactModule(name = ElasticReplayMaskViewManager.REACT_CLASS)
class ElasticReplayMaskViewManager : ReactViewManager() {
    override fun getName(): String = REACT_CLASS

    override fun createViewInstance(context: ThemedReactContext): ReactViewGroup {
        return ElasticReplayMaskView(context)
    }

    public override fun prepareToRecycleView(
        reactContext: ThemedReactContext,
        view: ReactViewGroup,
    ): ReactViewGroup? {
        val recycled = super.prepareToRecycleView(reactContext, view)
        if (recycled != null) {
            ElasticSessionReplay.maskView(recycled)
        }
        return recycled
    }

    companion object {
        const val REACT_CLASS = "ElasticReplayMaskView"
    }
}

@ReactModule(name = ElasticReplayUnmaskViewManager.REACT_CLASS)
class ElasticReplayUnmaskViewManager : ReactViewManager() {
    override fun getName(): String = REACT_CLASS

    override fun createViewInstance(context: ThemedReactContext): ReactViewGroup {
        return ElasticReplayUnmaskView(context)
    }

    public override fun prepareToRecycleView(
        reactContext: ThemedReactContext,
        view: ReactViewGroup,
    ): ReactViewGroup? {
        (view as? ElasticReplayUnmaskView)?.clearAllPropagatedUnmaskTags()
        val recycled = super.prepareToRecycleView(reactContext, view)
        if (recycled != null) {
            ElasticSessionReplay.unmaskView(recycled)
        }
        return recycled
    }

    override fun onDropViewInstance(view: ReactViewGroup) {
        (view as? ElasticReplayUnmaskView)?.clearAllPropagatedUnmaskTags()
        super.onDropViewInstance(view)
    }

    companion object {
        const val REACT_CLASS = "ElasticReplayUnmaskView"
    }
}
