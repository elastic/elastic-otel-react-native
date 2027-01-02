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

const mockNativeBridge: Record<string, jest.Mock | undefined> = {
  configureReplay: jest.fn(),
  emitLog: jest.fn(),
  endSpan: jest.fn(),
  flushReplay: jest.fn(),
  getStatus: jest.fn(),
  isReplayRecording: jest.fn(),
  pauseReplay: jest.fn(),
  recordJavaScriptCrash: jest.fn(),
  recordWidgetClick: jest.fn(),
  recordWidgetScroll: jest.fn(),
  resumeReplay: jest.fn(),
  setScreenName: jest.fn(),
  startSpan: jest.fn(),
  triggerErrorReplay: jest.fn(),
};

const mockPlatform = { OS: 'android' };
const mockCodegenNativeComponent = jest.fn((name: string) => name);

jest.mock('react-native', () => ({
  NativeModules: {
    ElasticOtelReactNative: mockNativeBridge,
  },
  Platform: mockPlatform,
  View: 'View',
  codegenNativeComponent: mockCodegenNativeComponent,
}));

import React from 'react';
import { NativeModules } from 'react-native';
import {
  __createScrollHandler,
  __widgetContent,
  __wrapPressHandler,
  __wrapScrollHandler,
  configureReplay,
  emitLog,
  flushReplay,
  getStatus,
  isReplayRecording,
  pauseReplay,
  REPLAY_MASK_TAG,
  REPLAY_MASK_VIEW_NAME,
  REPLAY_UNMASK_TAG,
  REPLAY_UNMASK_VIEW_NAME,
  ReplayMask,
  ReplayUnmask,
  recordWidgetClick,
  recordWidgetScroll,
  resumeReplay,
  setScreenName,
  startSpan,
  triggerErrorReplay,
} from '../src';

beforeEach(() => {
  jest.clearAllMocks();
  mockPlatform.OS = 'android';
  mockNativeBridge.configureReplay!.mockResolvedValue(undefined);
  mockNativeBridge.startSpan!.mockResolvedValue('span-1');
  mockNativeBridge.emitLog!.mockResolvedValue(undefined);
  mockNativeBridge.flushReplay!.mockResolvedValue(undefined);
  mockNativeBridge.isReplayRecording!.mockResolvedValue(true);
  mockNativeBridge.pauseReplay!.mockResolvedValue(undefined);
  mockNativeBridge.recordWidgetClick!.mockResolvedValue(undefined);
  mockNativeBridge.recordWidgetScroll!.mockResolvedValue(undefined);
  mockNativeBridge.resumeReplay!.mockResolvedValue(undefined);
  mockNativeBridge.setScreenName!.mockResolvedValue(undefined);
  mockNativeBridge.triggerErrorReplay!.mockResolvedValue(true);
});

test('legacy and omitted span options create a root span', async () => {
  await expect(startSpan('legacy')).resolves.toBe('span-1');
  await expect(startSpan('omitted', {})).resolves.toBe('span-1');

  expect(mockNativeBridge.startSpan).toHaveBeenNthCalledWith(1, 'legacy', null);
  expect(mockNativeBridge.startSpan).toHaveBeenNthCalledWith(
    2,
    'omitted',
    null,
  );
});

test('parent and log options delegate only their opaque handles', async () => {
  await startSpan('child', { parentSpanHandle: 'span-7' });
  await emitLog('correlated', 'warn', { spanHandle: 'span-8' });

  expect(mockNativeBridge.startSpan).toHaveBeenCalledWith('child', 'span-7');
  expect(mockNativeBridge.emitLog).toHaveBeenCalledWith(
    'correlated',
    'warn',
    'span-8',
  );
});

test('legacy and omitted log options remain independent', async () => {
  await emitLog('legacy', 'error');
  await emitLog('default severity');
  await emitLog('omitted', 'info', {});

  expect(mockNativeBridge.emitLog).toHaveBeenNthCalledWith(
    1,
    'legacy',
    'error',
    null,
  );
  expect(mockNativeBridge.emitLog).toHaveBeenNthCalledWith(
    2,
    'default severity',
    'info',
    null,
  );
  expect(mockNativeBridge.emitLog).toHaveBeenNthCalledWith(
    3,
    'omitted',
    'info',
    null,
  );
});

test.each([
  ['not an object', 'span-1'],
  ['an array', []],
  ['null', null],
  ['a non-plain object', new Date()],
  ['an unknown field', { parentSpanHandle: 'span-1', traceId: 'trace' }],
  ['a non-string handle', { parentSpanHandle: 1 }],
  ['a blank handle', { parentSpanHandle: ' ' }],
])('startSpan rejects %s without invoking native', async (_name, options) => {
  await expect(startSpan('child', options as never)).rejects.toBeInstanceOf(
    TypeError,
  );
  expect(mockNativeBridge.startSpan).not.toHaveBeenCalled();
});

test.each([
  ['an unknown field', { spanHandle: 'span-1', spanId: 'span-id' }],
  ['a non-string handle', { spanHandle: false }],
  ['a blank handle', { spanHandle: '' }],
])('emitLog rejects %s without invoking native', async (_name, options) => {
  await expect(
    emitLog('body', 'info', options as never),
  ).rejects.toBeInstanceOf(TypeError);
  expect(mockNativeBridge.emitLog).not.toHaveBeenCalled();
});

test('native promise rejections propagate unchanged', async () => {
  const error = new Error('Unknown or already-ended span handle');
  mockNativeBridge.startSpan.mockRejectedValueOnce(error);
  mockNativeBridge.emitLog.mockRejectedValueOnce(error);

  await expect(
    startSpan('child', { parentSpanHandle: 'span-404' }),
  ).rejects.toBe(error);
  await expect(
    emitLog('body', 'info', { spanHandle: 'span-404' }),
  ).rejects.toBe(error);
});

test('recordWidgetClick validates and delegates a true interaction request', async () => {
  await recordWidgetClick({
    widgetId: 'forecast.fetch',
    widgetName: 'Fetch forecast',
    timestamp: 1234,
  });

  expect(mockNativeBridge.recordWidgetClick).toHaveBeenCalledWith(
    'forecast.fetch',
    'Fetch forecast',
    1234,
  );
});

test('recordWidgetScroll validates and delegates a true interaction request', async () => {
  await expect(
    recordWidgetScroll({ widgetId: ' ', timestamp: 1234 }),
  ).rejects.toBeInstanceOf(TypeError);
  expect(mockNativeBridge.recordWidgetScroll).not.toHaveBeenCalled();

  await recordWidgetScroll({
    widgetId: 'forecast.list',
    widgetName: 'Forecast',
    timestamp: 1234,
  });

  expect(mockNativeBridge.recordWidgetScroll).toHaveBeenCalledWith(
    'forecast.list',
    'Forecast',
    1234,
  );
});

test.each([
  ['not an object', 'options'],
  ['an array', []],
  ['an unknown field', { widgetId: 'id', timestamp: 1, extra: true }],
  ['a missing ID', { timestamp: 1 }],
  ['a blank ID', { widgetId: ' ', timestamp: 1 }],
  ['a blank name', { widgetId: 'id', widgetName: '', timestamp: 1 }],
  ['a non-finite timestamp', { widgetId: 'id', timestamp: Infinity }],
])(
  'recordWidgetClick rejects %s without invoking native',
  async (_name, value) => {
    await expect(recordWidgetClick(value as never)).rejects.toBeInstanceOf(
      TypeError,
    );
    expect(mockNativeBridge.recordWidgetClick).not.toHaveBeenCalled();
  },
);

test('wrapped handlers emit fire-and-forget telemetry and preserve semantics', () => {
  const unresolved = new Promise<void>(() => {});
  mockNativeBridge.recordWidgetClick.mockReturnValueOnce(unresolved);
  jest.spyOn(Date, 'now').mockReturnValue(2468);
  const receiver = { value: 7 };
  function handler(this: typeof receiver, increment: number) {
    return this.value + increment;
  }

  const wrapped = __wrapPressHandler(
    handler,
    'Pressable',
    ['forecast.fetch'],
    ['Fetch'],
  );
  const result = wrapped.call(receiver, 5);

  expect(result).toBe(12);
  expect(mockNativeBridge.recordWidgetClick).toHaveBeenCalledWith(
    'forecast.fetch',
    'Fetch',
    2468,
  );
});

test('wrapped handlers preserve throws, returned promises, and invocation count', async () => {
  const rejection = new Error('telemetry unavailable');
  mockNativeBridge.recordWidgetClick.mockRejectedValue(rejection);
  const expected = Promise.resolve('result');
  const promiseHandler = jest.fn(() => expected);
  const wrappedPromise = __wrapPressHandler(
    promiseHandler,
    'Pressable',
    ['promise'],
    [],
  );

  expect(wrappedPromise()).toBe(expected);
  expect(promiseHandler).toHaveBeenCalledTimes(1);
  await expect(expected).resolves.toBe('result');

  const handlerError = new Error('handler failed');
  const throwingHandler = jest.fn(() => {
    throw handlerError;
  });
  const wrappedThrow = __wrapPressHandler(
    throwingHandler,
    'Pressable',
    ['throw'],
    [],
  );
  expect(() => wrappedThrow()).toThrow(handlerError);
  expect(throwingHandler).toHaveBeenCalledTimes(1);
  await Promise.resolve();
});

test('wrapped handlers still run when the native bridge is unavailable', () => {
  const saved = NativeModules.ElasticOtelReactNative;
  delete NativeModules.ElasticOtelReactNative;
  const handler = jest.fn((value: string) => value);
  try {
    expect(
      __wrapPressHandler(handler, 'Pressable', ['offline'], [])('ok'),
    ).toBe('ok');
    expect(handler).toHaveBeenCalledWith('ok');
  } finally {
    NativeModules.ElasticOtelReactNative = saved;
  }
});

test('the first candidate that is a non-empty string wins', () => {
  const wrapped = __wrapPressHandler(
    () => {},
    'Pressable',
    [undefined, null, '', '  ', 7, ['id'], 'save', 'later'],
    [false, ' Save order ', 'later'],
  );
  wrapped();

  expect(mockNativeBridge.recordWidgetClick).toHaveBeenCalledWith(
    'save',
    ' Save order ',
    expect.any(Number),
  );
});

test('the widget id falls back to the component name and the name is omitted', () => {
  __wrapPressHandler(() => {}, 'DemoButton', [undefined, ' '], [null, ''])();

  expect(mockNativeBridge.recordWidgetClick).toHaveBeenCalledWith(
    'DemoButton',
    null,
    expect.any(Number),
  );
});

test('a non-function handler passes through unchanged', () => {
  for (const handler of [undefined, null, 'save', { handleEvent() {} }]) {
    expect(__wrapPressHandler(handler, 'Pressable', ['id'], [])).toBe(handler);
  }
});

test('widget content joins strings and finite numbers with single spaces', () => {
  expect(
    __widgetContent(' Fetch ', 'forecast', 3, ' ', NaN, null, false, {}, [1]),
  ).toBe('Fetch forecast 3');
  expect(__widgetContent(undefined, Infinity, '')).toBe('');
});

test('the wrapper is stable for a stable handler and an unchanged identity', () => {
  const handler = jest.fn();
  const first = __wrapPressHandler(handler, 'Pressable', ['save'], ['Save']);
  const rerendered = __wrapPressHandler(
    handler,
    'Pressable',
    ['save'],
    ['Save'],
  );
  const renamed = __wrapPressHandler(handler, 'Pressable', ['save'], ['Saved']);
  const other = __wrapPressHandler(handler, 'Pressable', ['retry'], ['Retry']);

  expect(rerendered).toBe(first);
  expect(renamed).not.toBe(first);
  expect(other).not.toBe(first);

  renamed();
  other();
  expect(mockNativeBridge.recordWidgetClick).toHaveBeenNthCalledWith(
    1,
    'save',
    'Saved',
    expect.any(Number),
  );
  expect(mockNativeBridge.recordWidgetClick).toHaveBeenNthCalledWith(
    2,
    'retry',
    'Retry',
    expect.any(Number),
  );
  expect(handler).toHaveBeenCalledTimes(2);
});

test('elements sharing a handler and the fallback id keep their own names', () => {
  const handler = jest.fn();
  const save = __wrapPressHandler(handler, 'Pressable', [], ['Save']);
  const cancel = __wrapPressHandler(handler, 'Pressable', [], ['Cancel']);

  expect(cancel).not.toBe(save);
  expect(__wrapPressHandler(handler, 'Pressable', [], ['Save'])).toBe(save);

  save();
  cancel();
  expect(mockNativeBridge.recordWidgetClick).toHaveBeenNthCalledWith(
    1,
    'Pressable',
    'Save',
    expect.any(Number),
  );
  expect(mockNativeBridge.recordWidgetClick).toHaveBeenNthCalledWith(
    2,
    'Pressable',
    'Cancel',
    expect.any(Number),
  );
});

test('a stable handler keeps a cached wrapper for each of 500 identities', () => {
  const handler = jest.fn();
  const ids = Array.from({ length: 500 }, (_, index) => `row-${index}`);
  const first = ids.map((id) =>
    __wrapPressHandler(handler, 'Pressable', [id], []),
  );

  ids.forEach((id, index) => {
    expect(__wrapPressHandler(handler, 'Pressable', [id], [])).toBe(
      first[index],
    );
  });
});

test('past 500 identities the least recently used wrapper is evicted', () => {
  const handler = jest.fn();
  const ids = [
    'a',
    ...Array.from({ length: 500 }, (_, index) => `row-${index}`),
  ];
  const wrap = (id: string) =>
    __wrapPressHandler(handler, 'Pressable', [id], []);
  const first = ids.slice(0, 500).map(wrap);

  expect(wrap('a')).toBe(first[0]);
  wrap(ids[500]);

  expect(wrap('a')).toBe(first[0]);
  const recreated = wrap(ids[1]);
  expect(recreated).not.toBe(first[1]);

  recreated();
  expect(mockNativeBridge.recordWidgetClick).toHaveBeenCalledWith(
    ids[1],
    null,
    expect.any(Number),
  );
});

test('bridge-unavailable errors are platform-neutral', () => {
  const saved = NativeModules.ElasticOtelReactNative;
  delete NativeModules.ElasticOtelReactNative;
  try {
    expect(() => getStatus()).toThrow(
      'Native autolinking must be enabled and the app rebuilt.',
    );
  } finally {
    NativeModules.ElasticOtelReactNative = saved;
  }
});

describe('initialize', () => {
  type Handler = (error: unknown, isFatal?: boolean) => void;
  const calls: string[] = [];
  let previousHandler: jest.Mock;
  let installed: Handler | undefined;
  let setGlobalHandler: jest.Mock;

  // A fresh module per test, because installing the hook is once per module.
  function freshSdk(): { initialize: typeof import('../src').initialize } {
    let sdk: typeof import('../src') | undefined;
    jest.isolateModules(() => {
      sdk = require('../src');
    });
    return sdk as typeof import('../src');
  }

  beforeEach(() => {
    calls.length = 0;
    installed = undefined;
    previousHandler = jest.fn(() => {
      calls.push('previous');
    });
    setGlobalHandler = jest.fn((handler: Handler) => {
      installed = handler;
    });
    (globalThis as Record<string, unknown>).ErrorUtils = {
      getGlobalHandler: () => previousHandler,
      setGlobalHandler,
    };
    mockNativeBridge.getStatus.mockResolvedValue({ ready: true });
    mockNativeBridge.isReplayRecording!.mockResolvedValue(false);
    mockNativeBridge.recordJavaScriptCrash.mockImplementation(() => {
      calls.push('bridge');
      return true;
    });
  });

  afterEach(() => {
    delete (globalThis as Record<string, unknown>).ErrorUtils;
  });

  test('a fatal error is recorded once and then reaches the previous handler', async () => {
    await freshSdk().initialize();
    const error = new TypeError('boom');
    const before = Date.now();

    installed!(error, true);

    expect(mockNativeBridge.recordJavaScriptCrash).toHaveBeenCalledTimes(1);
    expect(mockNativeBridge.recordJavaScriptCrash).toHaveBeenCalledWith(
      'TypeError',
      'boom',
      error.stack,
      expect.any(Number),
    );
    expect(
      mockNativeBridge.recordJavaScriptCrash.mock.calls[0][3],
    ).toBeGreaterThanOrEqual(before);
    expect(previousHandler).toHaveBeenCalledTimes(1);
    expect(previousHandler).toHaveBeenCalledWith(error, true);
    expect(calls).toEqual(['bridge', 'previous']);
  });

  test('the previous handler runs when the bridge throws or returns false', async () => {
    await freshSdk().initialize();
    mockNativeBridge.recordJavaScriptCrash.mockImplementationOnce(() => {
      throw new Error('native failed');
    });
    installed!(new Error('first'), true);
    mockNativeBridge.recordJavaScriptCrash.mockReturnValueOnce(false);
    installed!(new Error('second'), true);

    expect(previousHandler).toHaveBeenCalledTimes(2);
  });

  test('a non-fatal error only reaches the previous handler', async () => {
    await freshSdk().initialize();

    installed!(new Error('soft'), false);
    installed!(new Error('unflagged'));

    expect(mockNativeBridge.recordJavaScriptCrash).not.toHaveBeenCalled();
    expect(mockNativeBridge.triggerErrorReplay).not.toHaveBeenCalled();
    expect(previousHandler).toHaveBeenCalledTimes(2);
  });

  test('captureErrors false and a second initialize install nothing new', async () => {
    const off = freshSdk();
    await off.initialize({ captureErrors: false });
    expect(setGlobalHandler).not.toHaveBeenCalled();

    const on = freshSdk();
    await on.initialize({ captureErrors: true });
    await on.initialize();
    expect(setGlobalHandler).toHaveBeenCalledTimes(1);
  });

  test('invalid options are rejected before any native call', async () => {
    const sdk = freshSdk();

    for (const options of [
      null,
      'yes',
      [],
      { captureErrors: 'yes' },
      { captureErrors: true, other: 1 },
    ]) {
      await expect(sdk.initialize(options as never)).rejects.toThrow(TypeError);
    }
    expect(mockNativeBridge.getStatus).not.toHaveBeenCalled();
  });

  test('an unready native side rejects and installs nothing', async () => {
    mockNativeBridge.getStatus.mockResolvedValue({ ready: false });

    await expect(freshSdk().initialize()).rejects.toThrow(
      'native bootstrap has not run',
    );
    expect(setGlobalHandler).not.toHaveBeenCalled();
  });

  test('an unavailable bridge rejects with the platform-neutral error', async () => {
    const saved = NativeModules.ElasticOtelReactNative;
    delete NativeModules.ElasticOtelReactNative;
    try {
      await expect(freshSdk().initialize()).rejects.toThrow(
        'Native autolinking must be enabled and the app rebuilt.',
      );
    } finally {
      NativeModules.ElasticOtelReactNative = saved;
    }
  });

  test('thrown values that are not errors convert without throwing', async () => {
    await freshSdk().initialize();
    const hostile = {
      toString() {
        throw new Error('no string form');
      },
    };

    for (const value of ['plain text', null, undefined, 42, hostile]) {
      installed!(value, true);
    }

    expect(mockNativeBridge.recordJavaScriptCrash).toHaveBeenNthCalledWith(
      1,
      'Error',
      'plain text',
      '',
      expect.any(Number),
    );
    expect(mockNativeBridge.recordJavaScriptCrash).toHaveBeenNthCalledWith(
      2,
      'Error',
      'null',
      '',
      expect.any(Number),
    );
    // The hostile value still records, with an empty message.
    expect(mockNativeBridge.recordJavaScriptCrash).toHaveBeenNthCalledWith(
      5,
      'Error',
      '',
      '',
      expect.any(Number),
    );
    expect(mockNativeBridge.recordJavaScriptCrash).toHaveBeenCalledTimes(5);
    expect(previousHandler).toHaveBeenCalledTimes(5);
  });

  test('an object without a prototype and an error with a throwing stack still record', async () => {
    await freshSdk().initialize();
    const stackless = new Error('stackless');
    Object.defineProperty(stackless, 'stack', {
      get() {
        throw new Error('no stack');
      },
    });

    installed!(Object.create(null), true);
    installed!(stackless, true);

    expect(mockNativeBridge.recordJavaScriptCrash).toHaveBeenNthCalledWith(
      1,
      'Error',
      '',
      '',
      expect.any(Number),
    );
    expect(mockNativeBridge.recordJavaScriptCrash).toHaveBeenNthCalledWith(
      2,
      'Error',
      'stackless',
      '',
      expect.any(Number),
    );
    expect(previousHandler).toHaveBeenCalledTimes(2);
  });

  test('a Proxy whose prototype lookup throws, and a revoked Proxy, still record', async () => {
    await freshSdk().initialize();
    const throwingTrap = new Proxy(
      {},
      {
        getPrototypeOf() {
          throw new Error('no prototype');
        },
      },
    );
    const { proxy: revoked, revoke } = Proxy.revocable({}, {});
    revoke();

    installed!(throwingTrap, true);
    installed!(revoked, true);

    expect(mockNativeBridge.recordJavaScriptCrash).toHaveBeenCalledTimes(2);
    // The trap only affects classification, so the string form still works.
    expect(mockNativeBridge.recordJavaScriptCrash).toHaveBeenNthCalledWith(
      1,
      'Error',
      '[object Object]',
      '',
      expect.any(Number),
    );
    expect(mockNativeBridge.recordJavaScriptCrash).toHaveBeenNthCalledWith(
      2,
      'Error',
      '',
      '',
      expect.any(Number),
    );
    expect(previousHandler).toHaveBeenCalledTimes(2);
    // Compare by identity: deep equality would call the throwing trap.
    expect(previousHandler.mock.calls[0][0]).toBe(throwingTrap);
    expect(previousHandler.mock.calls[0][1]).toBe(true);
    expect(previousHandler.mock.calls[1][0]).toBe(revoked);
    expect(previousHandler.mock.calls[1][1]).toBe(true);
  });

  test('an error without a usable name or stack still converts', async () => {
    await freshSdk().initialize();
    const error = new Error('odd');
    error.name = ' ';
    error.stack = undefined;

    installed!(error, true);

    expect(mockNativeBridge.recordJavaScriptCrash).toHaveBeenCalledWith(
      'Error',
      'odd',
      '',
      expect.any(Number),
    );
  });
});

test('the injected scroll handler is stable for an unchanged identity', () => {
  const first = __createScrollHandler('FlatList', ['items'], ['Items']);
  const rerendered = __createScrollHandler('FlatList', ['items'], ['Items']);
  expect(typeof first).toBe('function');
  expect(rerendered).toBe(first);
});

test('scroll preserves an app-supplied undefined handler', () => {
  expect(
    __wrapScrollHandler(undefined, 'AppList', ['items'], ['Items']),
  ).toBeUndefined();
  expect(mockNativeBridge.recordWidgetScroll).not.toHaveBeenCalled();
});

describe('session replay', () => {
  test('configureReplay defaults to disabled with privacy-first masking enabled', async () => {
    await configureReplay();

    expect(mockNativeBridge.configureReplay).toHaveBeenCalledWith({
      enabled: false,
      sampleRate: 1,
      maskAllText: true,
      maskAllImages: true,
      maskAllInputs: true,
    });
  });

  test('configureReplay forwards full options including maskViewClasses and unmaskViewClasses', async () => {
    await configureReplay({
      enabled: true,
      sampleRate: 0.5,
      maskAllText: false,
      maskAllImages: false,
      maskAllInputs: false,
      maskViewClasses: [
        ' com.example.SensitiveCardView ',
        'com.example.OtherCardView',
      ],
      unmaskViewClasses: ['com.example.PublicBadgeView'],
      frameRate: 2,
      scale: 0.75,
      videoBitRate: 100000,
      segmentDurationMs: 3000,
      maxChunkBytes: 65536,
    });

    expect(mockNativeBridge.configureReplay).toHaveBeenCalledWith({
      enabled: true,
      sampleRate: 0.5,
      maskAllText: false,
      maskAllImages: false,
      maskAllInputs: false,
      maskViewClasses: [
        'com.example.SensitiveCardView',
        'com.example.OtherCardView',
      ],
      unmaskViewClasses: ['com.example.PublicBadgeView'],
      frameRate: 2,
      scale: 0.75,
      videoBitRate: 100000,
      segmentDurationMs: 3000,
      maxChunkBytes: 65536,
    });
  });

  test.each([
    ['null', null],
    ['array', []],
    ['unknown key', { enabled: true, extra: 1 }],
    ['unsupported format option', { format: 'mp4/h264' }],
    ['unsupported webpQuality option', { webpQuality: 40 }],
    ['unsupported errorSampleRate option', { errorSampleRate: 0.5 }],
    [
      'unsupported errorBufferDurationMs option',
      { errorBufferDurationMs: 30000 },
    ],
    ['unsupported idleTimeoutSeconds option', { idleTimeoutSeconds: 120 }],
    ['non-boolean enabled', { enabled: 'yes' }],
    ['non-boolean maskAllText', { maskAllText: 1 }],
    ['non-boolean maskAllImages', { maskAllImages: 'no' }],
    ['non-boolean maskAllInputs', { maskAllInputs: 0 }],
    ['non-array maskViewClasses', { maskViewClasses: 'MyView' }],
    ['non-string entry in maskViewClasses', { maskViewClasses: [123] }],
    ['blank entry in maskViewClasses', { maskViewClasses: ['  '] }],
    ['non-array unmaskViewClasses', { unmaskViewClasses: {} }],
    ['blank entry in unmaskViewClasses', { unmaskViewClasses: [''] }],
    ['sampleRate < 0', { sampleRate: -0.1 }],
    ['sampleRate > 1', { sampleRate: 1.5 }],
    ['sampleRate NaN', { sampleRate: Number.NaN }],
    ['frameRate non-int', { frameRate: 1.5 }],
    ['frameRate out of range', { frameRate: 6 }],
    ['scale out of range', { scale: 0.05 }],
    ['videoBitRate <= 0', { videoBitRate: 0 }],
    ['videoBitRate > int32 max', { videoBitRate: 2147483648 }],
    ['segmentDurationMs < 1000', { segmentDurationMs: 500 }],
    ['maxChunkBytes < 1024', { maxChunkBytes: 512 }],
    ['maxChunkBytes > int32 max', { maxChunkBytes: 2147483648 }],
  ])(
    'configureReplay rejects %s without invoking native',
    async (_name, input) => {
      await expect(configureReplay(input as never)).rejects.toBeInstanceOf(
        TypeError,
      );
      expect(mockNativeBridge.configureReplay).not.toHaveBeenCalled();
    },
  );

  test('setScreenName forwards names and null and rejects blanks', async () => {
    await setScreenName('CatalogScreen');
    await setScreenName(null);

    expect(mockNativeBridge.setScreenName).toHaveBeenNthCalledWith(
      1,
      'CatalogScreen',
    );
    expect(mockNativeBridge.setScreenName).toHaveBeenNthCalledWith(2, null);

    for (const invalid of ['', '   ', 123, undefined]) {
      await expect(setScreenName(invalid as never)).rejects.toBeInstanceOf(
        TypeError,
      );
    }
  });

  test('lifecycle controls and triggerErrorReplay delegate to native', async () => {
    await pauseReplay();
    await resumeReplay();
    await flushReplay();
    await expect(isReplayRecording()).resolves.toBe(true);
    await expect(triggerErrorReplay()).resolves.toBe(true);

    expect(mockNativeBridge.pauseReplay).toHaveBeenCalledTimes(1);
    expect(mockNativeBridge.resumeReplay).toHaveBeenCalledTimes(1);
    expect(mockNativeBridge.flushReplay).toHaveBeenCalledTimes(1);
    expect(mockNativeBridge.isReplayRecording).toHaveBeenCalledTimes(1);
    expect(mockNativeBridge.triggerErrorReplay).toHaveBeenCalledTimes(1);
  });

  test('replay methods gracefully no-op when native bridge omits replay methods', async () => {
    const saved = {
      configureReplay: mockNativeBridge.configureReplay,
      setScreenName: mockNativeBridge.setScreenName,
      pauseReplay: mockNativeBridge.pauseReplay,
      resumeReplay: mockNativeBridge.resumeReplay,
      flushReplay: mockNativeBridge.flushReplay,
      isReplayRecording: mockNativeBridge.isReplayRecording,
      triggerErrorReplay: mockNativeBridge.triggerErrorReplay,
    };
    delete mockNativeBridge.configureReplay;
    delete mockNativeBridge.setScreenName;
    delete mockNativeBridge.pauseReplay;
    delete mockNativeBridge.resumeReplay;
    delete mockNativeBridge.flushReplay;
    delete mockNativeBridge.isReplayRecording;
    delete mockNativeBridge.triggerErrorReplay;

    try {
      await expect(configureReplay({ enabled: true })).resolves.toBeUndefined();
      await expect(setScreenName('CatalogScreen')).resolves.toBeUndefined();
      await expect(pauseReplay()).resolves.toBeUndefined();
      await expect(resumeReplay()).resolves.toBeUndefined();
      await expect(flushReplay()).resolves.toBeUndefined();
      await expect(isReplayRecording()).resolves.toBe(false);
      await expect(triggerErrorReplay()).resolves.toBe(false);
      await expect(setScreenName('   ')).rejects.toBeInstanceOf(TypeError);
    } finally {
      Object.assign(mockNativeBridge, saved);
    }
  });

  test('initialize forwards replay config and triggers replay flush on non-fatal JS errors', async () => {
    type Handler = (error: unknown, isFatal?: boolean) => void;
    let installed: Handler | undefined;
    const previous = jest.fn();
    (globalThis as Record<string, unknown>).ErrorUtils = {
      getGlobalHandler: () => previous,
      setGlobalHandler: (handler: Handler) => {
        installed = handler;
      },
    };
    mockNativeBridge.getStatus!.mockResolvedValue({ ready: true });

    let sdk: typeof import('../src') | undefined;
    jest.isolateModules(() => {
      sdk = require('../src');
    });

    try {
      await sdk!.initialize({
        replay: {
          enabled: true,
          sampleRate: 0.5,
          maskAllImages: false,
          maskViewClasses: ['com.example.PinPadView'],
        },
      });

      expect(mockNativeBridge.configureReplay).toHaveBeenCalledWith({
        enabled: true,
        sampleRate: 0.5,
        maskAllText: true,
        maskAllImages: false,
        maskAllInputs: true,
        maskViewClasses: ['com.example.PinPadView'],
      });

      const softError = new Error('handled boundary error');
      installed!(softError, false);

      expect(mockNativeBridge.triggerErrorReplay).toHaveBeenCalledTimes(1);
      expect(mockNativeBridge.recordJavaScriptCrash).not.toHaveBeenCalled();
      expect(previous).toHaveBeenCalledWith(softError, false);
    } finally {
      delete (globalThis as Record<string, unknown>).ErrorUtils;
    }
  });

  test('initialize without replay option honors native-enabled replay for non-fatal JS errors', async () => {
    type Handler = (error: unknown, isFatal?: boolean) => void;
    let installed: Handler | undefined;
    const previous = jest.fn();
    (globalThis as Record<string, unknown>).ErrorUtils = {
      getGlobalHandler: () => previous,
      setGlobalHandler: (handler: Handler) => {
        installed = handler;
      },
    };
    mockNativeBridge.getStatus!.mockResolvedValue({ ready: true });
    mockNativeBridge.isReplayRecording!.mockResolvedValue(true);

    let sdk: typeof import('../src') | undefined;
    jest.isolateModules(() => {
      sdk = require('../src');
    });

    try {
      await sdk!.initialize();

      const softError = new Error('native-enabled replay error');
      installed!(softError, false);

      expect(mockNativeBridge.configureReplay).not.toHaveBeenCalled();
      expect(mockNativeBridge.triggerErrorReplay).toHaveBeenCalledTimes(1);
      expect(previous).toHaveBeenCalledWith(softError, false);
    } finally {
      delete (globalThis as Record<string, unknown>).ErrorUtils;
    }
  });

  test('failed native configureReplay leaves previous replay enabled flag intact', async () => {
    type Handler = (error: unknown, isFatal?: boolean) => void;
    let installed: Handler | undefined;
    const previous = jest.fn();
    (globalThis as Record<string, unknown>).ErrorUtils = {
      getGlobalHandler: () => previous,
      setGlobalHandler: (handler: Handler) => {
        installed = handler;
      },
    };
    mockNativeBridge.getStatus!.mockResolvedValue({ ready: true });

    let sdk: typeof import('../src') | undefined;
    jest.isolateModules(() => {
      sdk = require('../src');
    });

    try {
      await sdk!.initialize({ replay: { enabled: true } });

      mockNativeBridge.configureReplay!.mockRejectedValueOnce(
        new Error('native rejected'),
      );
      await expect(sdk!.configureReplay({ enabled: false })).rejects.toThrow(
        'native rejected',
      );

      installed!(new Error('still recording'), false);
      expect(mockNativeBridge.triggerErrorReplay).toHaveBeenCalledTimes(1);

      await sdk!.configureReplay({ enabled: false });
      mockNativeBridge.configureReplay!.mockRejectedValueOnce(
        new Error('native rejected enable'),
      );
      await expect(sdk!.configureReplay({ enabled: true })).rejects.toThrow(
        'native rejected enable',
      );

      installed!(new Error('still disabled'), false);
      expect(mockNativeBridge.triggerErrorReplay).toHaveBeenCalledTimes(1);
    } finally {
      delete (globalThis as Record<string, unknown>).ErrorUtils;
    }
  });

  test('ReplayMask and ReplayUnmask render native wrappers on Android and preserve testID', () => {
    const child = React.createElement('Text', null, 'Secret');
    const masked = ReplayMask({
      style: { padding: 8 },
      testID: 'account-balance-card',
      collapsable: true,
      children: child,
    });
    const unmasked = ReplayUnmask({
      style: { padding: 4 },
      testID: 'public-header',
      children: child,
    });

    expect(REPLAY_MASK_TAG).toBe('elastic-replay-mask');
    expect(REPLAY_UNMASK_TAG).toBe('elastic-replay-unmask');
    expect(masked.type).toBe(REPLAY_MASK_VIEW_NAME);
    expect(masked.props).toEqual({
      style: { padding: 8 },
      testID: 'account-balance-card',
      children: child,
      collapsable: false,
    });
    expect(unmasked.type).toBe(REPLAY_UNMASK_VIEW_NAME);
    expect(unmasked.props).toEqual({
      style: { padding: 4 },
      testID: 'public-header',
      children: child,
      collapsable: false,
    });
  });

  test('ReplayMask and ReplayUnmask fall back to View on non-Android platforms', () => {
    mockPlatform.OS = 'ios';
    const child = React.createElement('Text', null, 'Content');
    const masked = ReplayMask({ testID: 'secret-card', children: child });
    const unmasked = ReplayUnmask({ testID: 'public-card', children: child });

    expect(masked.type).toBe('View');
    expect(masked.props).toEqual({
      testID: 'secret-card',
      children: child,
      collapsable: false,
    });
    expect(unmasked.type).toBe('View');
    expect(unmasked.props).toEqual({
      testID: 'public-card',
      children: child,
      collapsable: false,
    });
  });
});
