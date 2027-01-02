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

import React, {
  type ComponentType,
  type ReactElement,
  type ReactNode,
} from 'react';
import { NativeModules, Platform, View } from 'react-native';
import ElasticReplayMaskViewNativeComponent from './ElasticReplayMaskViewNativeComponent';
import ElasticReplayUnmaskViewNativeComponent from './ElasticReplayUnmaskViewNativeComponent';

export const REPLAY_MASK_TAG = 'elastic-replay-mask';
export const REPLAY_UNMASK_TAG = 'elastic-replay-unmask';
export const REPLAY_MASK_VIEW_NAME = 'ElasticReplayMaskView';
export const REPLAY_UNMASK_VIEW_NAME = 'ElasticReplayUnmaskView';

export type ReplayOptions = {
  /** Feature flag for session replay. Defaults to `false`. */
  enabled?: boolean;
  /** Fraction of sessions to record (0..1). Defaults to `1`. */
  sampleRate?: number;
  /** Mask text views by default. Defaults to `true`. */
  maskAllText?: boolean;
  /** Mask image views by default. Defaults to `true`. */
  maskAllImages?: boolean;
  /** Mask text input views by default. Defaults to `true`. */
  maskAllInputs?: boolean;
  /** Additional native view class names to mask. */
  maskViewClasses?: readonly string[];
  /** Native view class names whose default `maskAll*` masking is suppressed. */
  unmaskViewClasses?: readonly string[];
  /** Target capture frame rate in frames per second (1..5). */
  frameRate?: number;
  /** Downscale factor applied to captured bitmaps (0.1..1.0). */
  scale?: number;
  /** Target H.264 bitrate in bits per second. */
  videoBitRate?: number;
  /** Target video segment duration in milliseconds (>= 1000). */
  segmentDurationMs?: number;
  /** Maximum UTF-8 payload size in bytes per replay log chunk (>= 1024). */
  maxChunkBytes?: number;
};

type NormalizedReplayOptions = {
  enabled: boolean;
  sampleRate: number;
  maskAllText: boolean;
  maskAllImages: boolean;
  maskAllInputs: boolean;
  maskViewClasses?: string[];
  unmaskViewClasses?: string[];
  frameRate?: number;
  scale?: number;
  videoBitRate?: number;
  segmentDurationMs?: number;
  maxChunkBytes?: number;
};

export type ReplayMaskProps = {
  children?: ReactNode;
  style?: unknown;
  testID?: string;
  [prop: string]: unknown;
};

type NativeBridge = {
  getStatus(): Promise<OtelStatus>;
  startSpan(name: string, parentSpanHandle: string | null): Promise<string>;
  endSpan(handle: string): Promise<void>;
  emitLog(
    body: string,
    severity: LogSeverity,
    spanHandle: string | null,
  ): Promise<void>;
  recordWidgetClick(
    widgetId: string,
    widgetName: string | null,
    timestamp: number,
  ): Promise<void>;
  /** Blocking and synchronous on purpose; returns whether it recorded. */
  recordJavaScriptCrash(
    type: string,
    message: string,
    stacktrace: string,
    timestamp: number,
  ): boolean;

  recordWidgetScroll(
    widgetId: string,
    widgetName: string | null,
    timestamp: number,
  ): Promise<void>;

  configureReplay?(options: NormalizedReplayOptions): Promise<void>;
  setScreenName?(screenName: string | null): Promise<void>;
  pauseReplay?(): Promise<void>;
  resumeReplay?(): Promise<void>;
  flushReplay?(): Promise<void>;
  isReplayRecording?(): Promise<boolean>;
  triggerErrorReplay?(): Promise<boolean>;
};

function bridge(): NativeBridge {
  const nativeBridge = NativeModules.ElasticOtelReactNative as
    NativeBridge | undefined;
  if (!nativeBridge) {
    throw new Error(
      '@elastic/otel-react-native is unavailable. Native autolinking must be enabled and the app rebuilt.',
    );
  }

  return nativeBridge;
}

export type LogSeverity =
  'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal';

export type OtelStatus = {
  ready: boolean;
};

export type InitializeOptions = {
  /**
   * Record uncaught fatal JavaScript exceptions as `app.crash` records.
   * Defaults to `true`.
   */
  captureErrors?: boolean;
  /**
   * Feature-flagged session replay configuration. Disabled (`enabled: false`)
   * by default.
   */
  replay?: ReplayOptions;
};

export type StartSpanOptions = {
  /** An active bridge handle, not an OpenTelemetry trace ID or span ID. */
  parentSpanHandle?: string;
};

export type EmitLogOptions = {
  /** An active bridge handle, not an OpenTelemetry trace ID or span ID. */
  spanHandle?: string;
};

export type RecordWidgetClickOptions = {
  widgetId: string;
  widgetName?: string;
  /** Epoch timestamp in milliseconds captured when the interaction occurred. */
  timestamp: number;
};

function isPlainObject(value: unknown): value is object {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value))
  );
}

export type RecordWidgetScrollOptions = RecordWidgetClickOptions;

const MAX_INT32 = 0x7fffffff;

const REPLAY_OPTION_KEYS = new Set([
  'enabled',
  'sampleRate',
  'maskAllText',
  'maskAllImages',
  'maskAllInputs',
  'maskViewClasses',
  'unmaskViewClasses',
  'frameRate',
  'scale',
  'videoBitRate',
  'segmentDurationMs',
  'maxChunkBytes',
]);

function optionalHandle(
  options: unknown,
  key: 'parentSpanHandle' | 'spanHandle',
): string | null {
  if (options === undefined) {
    return null;
  }
  if (!isPlainObject(options)) {
    throw new TypeError(`Options must be an object containing only ${key}.`);
  }

  const keys = Object.keys(options);
  if (keys.some((optionKey) => optionKey !== key)) {
    throw new TypeError(`Options must contain only ${key}.`);
  }

  const handle = (options as Record<string, unknown>)[key];
  if (handle === undefined) {
    return null;
  }
  if (typeof handle !== 'string' || handle.trim() === '') {
    throw new TypeError(`${key} must be a non-blank opaque span handle.`);
  }
  return handle;
}

function optionalFiniteRange(
  values: Record<string, unknown>,
  key: string,
  min: number,
  max: number,
): number | undefined {
  const value = values[key];
  if (value === undefined) {
    return undefined;
  }
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < min ||
    value > max
  ) {
    throw new TypeError(
      `${key} must be a finite number between ${min} and ${max}.`,
    );
  }
  return value;
}

function optionalIntRange(
  values: Record<string, unknown>,
  key: string,
  min: number,
  max: number = Number.MAX_SAFE_INTEGER,
): number | undefined {
  const value = values[key];
  if (value === undefined) {
    return undefined;
  }
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < min ||
    value > max
  ) {
    throw new TypeError(
      max === Number.MAX_SAFE_INTEGER
        ? `${key} must be an integer >= ${min}.`
        : `${key} must be an integer between ${min} and ${max}.`,
    );
  }
  return value;
}

function optionalClassNameList(
  values: Record<string, unknown>,
  key: 'maskViewClasses' | 'unmaskViewClasses',
): string[] | undefined {
  const value = values[key];
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value)) {
    throw new TypeError(`${key} must be an array of non-blank class names.`);
  }
  const normalized: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string' || entry.trim() === '') {
      throw new TypeError(`${key} must contain only non-blank class names.`);
    }
    normalized.push(entry.trim());
  }
  return normalized;
}

function normalizeReplayOptions(options: unknown): NormalizedReplayOptions {
  if (options === undefined) {
    return {
      enabled: false,
      sampleRate: 1,
      maskAllText: true,
      maskAllImages: true,
      maskAllInputs: true,
    };
  }
  if (!isPlainObject(options)) {
    throw new TypeError('Replay options must be a plain object.');
  }
  for (const key of Object.keys(options)) {
    if (!REPLAY_OPTION_KEYS.has(key)) {
      throw new TypeError(`Replay options contain an unknown key: ${key}.`);
    }
  }

  const values = options as Record<string, unknown>;
  const enabled = values.enabled ?? false;
  if (typeof enabled !== 'boolean') {
    throw new TypeError('enabled must be a boolean when provided.');
  }
  const maskAllText = values.maskAllText ?? true;
  if (typeof maskAllText !== 'boolean') {
    throw new TypeError('maskAllText must be a boolean when provided.');
  }
  const maskAllImages = values.maskAllImages ?? true;
  if (typeof maskAllImages !== 'boolean') {
    throw new TypeError('maskAllImages must be a boolean when provided.');
  }
  const maskAllInputs = values.maskAllInputs ?? true;
  if (typeof maskAllInputs !== 'boolean') {
    throw new TypeError('maskAllInputs must be a boolean when provided.');
  }

  const sampleRate = optionalFiniteRange(values, 'sampleRate', 0, 1) ?? 1;
  const maskViewClasses = optionalClassNameList(values, 'maskViewClasses');
  const unmaskViewClasses = optionalClassNameList(values, 'unmaskViewClasses');
  const frameRate = optionalIntRange(values, 'frameRate', 1, 5);
  const scale = optionalFiniteRange(values, 'scale', 0.1, 1.0);
  const videoBitRate = optionalIntRange(values, 'videoBitRate', 1, MAX_INT32);
  const segmentDurationMs = optionalIntRange(values, 'segmentDurationMs', 1000);
  const maxChunkBytes = optionalIntRange(
    values,
    'maxChunkBytes',
    1024,
    MAX_INT32,
  );

  return {
    enabled,
    sampleRate,
    maskAllText,
    maskAllImages,
    maskAllInputs,
    ...(maskViewClasses === undefined ? {} : { maskViewClasses }),
    ...(unmaskViewClasses === undefined ? {} : { unmaskViewClasses }),
    ...(frameRate === undefined ? {} : { frameRate }),
    ...(scale === undefined ? {} : { scale }),
    ...(videoBitRate === undefined ? {} : { videoBitRate }),
    ...(segmentDurationMs === undefined ? {} : { segmentDurationMs }),
    ...(maxChunkBytes === undefined ? {} : { maxChunkBytes }),
  };
}

type GlobalErrorHandler = (error: unknown, isFatal?: boolean) => void;

// React Native defines this global in every supported version; the type is
// declared here so the SDK does not depend on a version's own declaration.
declare const ErrorUtils: {
  getGlobalHandler(): GlobalErrorHandler;
  setGlobalHandler(handler: GlobalErrorHandler): void;
};

let errorCaptureInstalled = false;
let replayConfiguredEnabled = false;

function initializeOptions(options: unknown): {
  captureErrors: boolean;
  replay?: NormalizedReplayOptions;
} {
  if (options === undefined) {
    return { captureErrors: true };
  }
  if (!isPlainObject(options)) {
    throw new TypeError('Initialize options must be a plain object.');
  }
  if (
    Object.keys(options).some(
      (key) => key !== 'captureErrors' && key !== 'replay',
    )
  ) {
    throw new TypeError(
      'Initialize options may contain only captureErrors and replay.',
    );
  }

  const { captureErrors, replay } = options as Record<string, unknown>;
  if (captureErrors !== undefined && typeof captureErrors !== 'boolean') {
    throw new TypeError('captureErrors must be a boolean when provided.');
  }
  return {
    captureErrors: captureErrors ?? true,
    ...(replay === undefined ? {} : { replay: normalizeReplayOptions(replay) }),
  };
}

function attempt<T>(read: () => T, fallback: T): T {
  try {
    return read();
  } catch {
    return fallback;
  }
}

// Each field falls back on its own, so an error whose properties or string
// form throw still produces a record.
function crashDetails(error: unknown): {
  type: string;
  message: string;
  stacktrace: string;
} {
  const caught = attempt(
    () => (error instanceof Error ? error : undefined),
    undefined,
  );
  return {
    type: attempt(
      () =>
        caught && typeof caught.name === 'string' && caught.name.trim() !== ''
          ? caught.name
          : 'Error',
      'Error',
    ),
    message: attempt(() => String(caught ? caught.message : error), ''),
    stacktrace: attempt(
      () => (caught && typeof caught.stack === 'string' ? caught.stack : ''),
      '',
    ),
  };
}

function installErrorCapture(): void {
  if (errorCaptureInstalled) {
    return;
  }

  const previous = ErrorUtils.getGlobalHandler();
  ErrorUtils.setGlobalHandler((error, isFatal) => {
    if (isFatal === true) {
      try {
        const { type, message, stacktrace } = crashDetails(error);
        bridge().recordJavaScriptCrash(type, message, stacktrace, Date.now());
      } catch {
        // Recording must never change what happens to the app.
      }
    } else if (replayConfiguredEnabled) {
      try {
        const trigger = bridge().triggerErrorReplay;
        if (typeof trigger === 'function') {
          void trigger().catch(() => {});
        }
      } catch {
        // Replay flush must never change what happens to the app.
      }
    }
    previous(error, isFatal);
  });
  errorCaptureInstalled = true;
}

/**
 * Switches on the JavaScript-side features once native bootstrap has run. It
 * never initializes the native SDK. Call it in the app entry file, before
 * `AppRegistry.registerComponent`.
 */
export async function initialize(options?: InitializeOptions): Promise<void> {
  const { captureErrors, replay } = initializeOptions(options);
  const status = await getStatus();
  if (!status.ready) {
    throw new Error(
      '@elastic/otel-react-native native bootstrap has not run. Initialize the native SDK at app start.',
    );
  }
  if (replay !== undefined) {
    await applyReplayConfiguration(replay);
  } else {
    replayConfiguredEnabled = await isReplayRecording().catch(() => false);
  }
  if (captureErrors) {
    installErrorCapture();
  }
}

async function applyReplayConfiguration(
  normalized: NormalizedReplayOptions,
): Promise<void> {
  const nativeBridge = bridge();
  if (typeof nativeBridge.configureReplay !== 'function') {
    replayConfiguredEnabled = false;
    return;
  }
  await nativeBridge.configureReplay(normalized);
  replayConfiguredEnabled = normalized.enabled;
}

/**
 * Configures session replay on supported native platforms (currently Android).
 * Disabled (`enabled: false`) by default.
 */
export async function configureReplay(options?: ReplayOptions): Promise<void> {
  const normalized = normalizeReplayOptions(options);
  await applyReplayConfiguration(normalized);
}

/**
 * Sets or clears (`null`) the current logical screen name attached to session
 * replay events.
 */
export async function setScreenName(name: string | null): Promise<void> {
  if (name !== null && (typeof name !== 'string' || name.trim() === '')) {
    throw new TypeError('screenName must be a non-blank string or null.');
  }
  const nativeBridge = bridge();
  if (typeof nativeBridge.setScreenName === 'function') {
    await nativeBridge.setScreenName(name);
  }
}

export async function pauseReplay(): Promise<void> {
  const nativeBridge = bridge();
  if (typeof nativeBridge.pauseReplay === 'function') {
    await nativeBridge.pauseReplay();
  }
}

export async function resumeReplay(): Promise<void> {
  const nativeBridge = bridge();
  if (typeof nativeBridge.resumeReplay === 'function') {
    await nativeBridge.resumeReplay();
  }
}

export async function flushReplay(): Promise<void> {
  const nativeBridge = bridge();
  if (typeof nativeBridge.flushReplay === 'function') {
    await nativeBridge.flushReplay();
  }
}

export async function isReplayRecording(): Promise<boolean> {
  const nativeBridge = bridge();
  if (typeof nativeBridge.isReplayRecording !== 'function') {
    return false;
  }
  return nativeBridge.isReplayRecording();
}

/**
 * Flushes buffered replay frames/segments on an error trigger. Returns whether
 * replay is actively recording.
 */
export async function triggerErrorReplay(): Promise<boolean> {
  const nativeBridge = bridge();
  if (typeof nativeBridge.triggerErrorReplay !== 'function') {
    return false;
  }
  return nativeBridge.triggerErrorReplay();
}

const NativeReplayMaskView =
  ElasticReplayMaskViewNativeComponent as unknown as ComponentType<
    Record<string, unknown>
  >;
const NativeReplayUnmaskView =
  ElasticReplayUnmaskViewNativeComponent as unknown as ComponentType<
    Record<string, unknown>
  >;
const FallbackReplayView = View as unknown as ComponentType<
  Record<string, unknown>
>;

/**
 * Marks its subtree as masked in session replay captures via the native
 * `ElasticReplayMaskView` wrapper on Android without overloading `testID`.
 * Falls back to a plain `View` on platforms without native replay wrappers.
 */
export function ReplayMask(props: ReplayMaskProps): ReactElement {
  const Component =
    Platform.OS === 'android' ? NativeReplayMaskView : FallbackReplayView;
  return React.createElement(Component, {
    ...props,
    collapsable: false,
  } as Record<string, unknown>);
}

/**
 * Opts its subtree out of automatic text/image/input masking in session replay
 * captures via the native `ElasticReplayUnmaskView` wrapper on Android
 * (password fields and opaque surfaces still remain masked). Falls back to a
 * plain `View` on platforms without native replay wrappers.
 */
export function ReplayUnmask(props: ReplayMaskProps): ReactElement {
  const Component =
    Platform.OS === 'android' ? NativeReplayUnmaskView : FallbackReplayView;
  return React.createElement(Component, {
    ...props,
    collapsable: false,
  } as Record<string, unknown>);
}

export function getStatus(): Promise<OtelStatus> {
  return bridge().getStatus();
}

export async function startSpan(
  name: string,
  options?: StartSpanOptions,
): Promise<string> {
  return bridge().startSpan(name, optionalHandle(options, 'parentSpanHandle'));
}

export function endSpan(handle: string): Promise<void> {
  return bridge().endSpan(handle);
}

export async function emitLog(
  body: string,
  severity: LogSeverity = 'info',
  options?: EmitLogOptions,
): Promise<void> {
  return bridge().emitLog(
    body,
    severity,
    optionalHandle(options, 'spanHandle'),
  );
}

export async function recordWidgetClick(
  options: RecordWidgetClickOptions,
): Promise<void> {
  const validated = widgetOptions(options, 'click');
  return bridge().recordWidgetClick(
    validated.widgetId,
    validated.widgetName,
    validated.timestamp,
  );
}

export async function recordWidgetScroll(
  options: RecordWidgetScrollOptions,
): Promise<void> {
  const validated = widgetOptions(options, 'scroll');
  return bridge().recordWidgetScroll(
    validated.widgetId,
    validated.widgetName,
    validated.timestamp,
  );
}

type InteractionHandler = (...args: never[]) => unknown;

const scrollNoop = () => {};

// One wrapper per handler, interaction, widget id, and widget name, so a memoized
// component keeps a stable prop while each element records its own identity.
// Each handler's map keeps its most recently used MAX_WRAPPERS_PER_HANDLER
// entries, in Map insertion order.
const interactionWrappers = new WeakMap<
  object,
  Map<string, InteractionHandler>
>();

// A long-lived handler would otherwise keep one wrapper per distinct identity
// for its whole lifetime. 500 is above the rows a default-window FlatList keeps
// mounted, so eviction normally touches only unmounted rows.
const MAX_WRAPPERS_PER_HANDLER = 500;

function firstValue(candidates: readonly unknown[]): string | null {
  const value = candidates.find(
    (candidate) => typeof candidate === 'string' && candidate.trim() !== '',
  );
  return value === undefined ? null : (value as string);
}

/** The element's visible text: strings and finite numbers, space-joined. */
export function __widgetContent(...parts: unknown[]): string {
  return parts
    .flatMap((part) => {
      if (typeof part === 'string') {
        const text = part.trim();
        return text ? [text] : [];
      }
      return typeof part === 'number' && Number.isFinite(part)
        ? [String(part)]
        : [];
    })
    .join(' ');
}

export function __wrapPressHandler<T>(
  handler: T,
  componentName: string,
  widgetIdCandidates: readonly unknown[],
  widgetNameCandidates: readonly unknown[],
): T {
  return wrapInteractionHandler(
    handler,
    componentName,
    widgetIdCandidates,
    widgetNameCandidates,
    'click',
  );
}

export function __wrapScrollHandler<T>(
  handler: T,
  componentName: string,
  widgetIdCandidates: readonly unknown[],
  widgetNameCandidates: readonly unknown[],
): T {
  return wrapInteractionHandler(
    handler,
    componentName,
    widgetIdCandidates,
    widgetNameCandidates,
    'scroll',
  );
}

export function __createScrollHandler(
  componentName: string,
  widgetIdCandidates: readonly unknown[],
  widgetNameCandidates: readonly unknown[],
): InteractionHandler {
  return __wrapScrollHandler(
    scrollNoop,
    componentName,
    widgetIdCandidates,
    widgetNameCandidates,
  );
}

function wrapInteractionHandler<T>(
  handler: T,
  componentName: string,
  widgetIdCandidates: readonly unknown[],
  widgetNameCandidates: readonly unknown[],
  interaction: 'click' | 'scroll',
): T {
  if (typeof handler !== 'function') {
    return handler;
  }

  const widgetId = firstValue(widgetIdCandidates) ?? componentName;
  const widgetName = firstValue(widgetNameCandidates);
  let wrappers = interactionWrappers.get(handler);
  if (!wrappers) {
    wrappers = new Map();
    interactionWrappers.set(handler, wrappers);
  }

  const key = JSON.stringify([interaction, widgetId, widgetName]);
  let wrapper = wrappers.get(key);
  if (wrapper) {
    // Re-insert the entry to mark it as the most recently used.
    wrappers.delete(key);
  } else {
    wrapper = function (this: unknown, ...args: never[]) {
      const record =
        interaction === 'click' ? recordWidgetClick : recordWidgetScroll;
      void record({
        widgetId,
        ...(widgetName === null ? {} : { widgetName }),
        timestamp: Date.now(),
      }).catch(() => {});
      return Reflect.apply(handler, this, args);
    };
  }
  wrappers.set(key, wrapper);
  if (wrappers.size > MAX_WRAPPERS_PER_HANDLER) {
    wrappers.delete(wrappers.keys().next().value as string);
  }
  return wrapper as T;
}

function widgetOptions(
  options: unknown,
  interaction: 'click' | 'scroll',
): {
  widgetId: string;
  widgetName: string | null;
  timestamp: number;
} {
  if (!isPlainObject(options)) {
    throw new TypeError(
      `Widget ${interaction} options must be a plain object.`,
    );
  }

  const keys = Object.keys(options);
  if (
    keys.some((key) => !['widgetId', 'widgetName', 'timestamp'].includes(key))
  ) {
    throw new TypeError(
      `Widget ${interaction} options may contain only widgetId, widgetName, and timestamp.`,
    );
  }

  const values = options as Record<string, unknown>;
  if (typeof values.widgetId !== 'string' || values.widgetId.trim() === '') {
    throw new TypeError('widgetId must be a non-blank string.');
  }
  if (
    values.widgetName !== undefined &&
    (typeof values.widgetName !== 'string' || values.widgetName.trim() === '')
  ) {
    throw new TypeError('widgetName must be a non-blank string when provided.');
  }
  if (
    typeof values.timestamp !== 'number' ||
    !Number.isFinite(values.timestamp)
  ) {
    throw new TypeError('timestamp must be a finite epoch millisecond number.');
  }

  return {
    widgetId: values.widgetId,
    widgetName: values.widgetName === undefined ? null : values.widgetName,
    timestamp: values.timestamp,
  };
}
