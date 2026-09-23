import assert from 'node:assert/strict';
import test from 'node:test';

import {
  NATIVE_RUNTIME_PROTOCOL_VERSION,
  parseNativeAccessibleControlActivationRequest,
  parseNativeAccessibleControlScrollRequest,
  parseNativeRuntimeAck,
  parseNativeAccessibleControlValue,
  parseNativeRuntimeIdentity,
  parseNativeSessionStorageFaults,
  parseNativeSessionStorageItemRequest,
  parseNativeSessionStorageKeyRequest,
  parseNativeSessionStorageValue,
} from '../../../services/nativeRuntime/runtimeProtocol.ts';

const base = {
  status: 'success',
  protocolVersion: NATIVE_RUNTIME_PROTOCOL_VERSION,
} as const;

test('native runtime protocol parses exact identity, reload, and storage values', () => {
  assert.deepEqual(
    parseNativeRuntimeIdentity({
      ...base,
      command: 'runtime_identity',
      bootId: 'boot-1',
    }),
    { ...base, command: 'runtime_identity', bootId: 'boot-1' },
  );
  assert.deepEqual(
    parseNativeRuntimeAck(
      { ...base, command: 'reload_main_webview' },
      'reload_main_webview',
    ),
    { ...base, command: 'reload_main_webview' },
  );
  assert.deepEqual(
    parseNativeSessionStorageValue({
      ...base,
      command: 'get_session_storage_item',
      key: 'sticky-text',
      value: '{"fontSize":16}',
    }),
    {
      ...base,
      command: 'get_session_storage_item',
      key: 'sticky-text',
      value: '{"fontSize":16}',
    },
  );
  assert.deepEqual(
    parseNativeSessionStorageValue({
      ...base,
      command: 'get_session_storage_item',
      key: 'missing',
      value: null,
    }),
    {
      ...base,
      command: 'get_session_storage_item',
      key: 'missing',
      value: null,
    },
  );
});

test('native runtime protocol validates raw storage requests without coercion', () => {
  assert.deepEqual(
    parseNativeSessionStorageItemRequest({
      key: 'sticky-text',
      value: '{"fontSize":16}',
    }),
    { key: 'sticky-text', value: '{"fontSize":16}' },
  );
  assert.deepEqual(
    parseNativeSessionStorageKeyRequest({ key: 'sticky-text' }),
    {
      key: 'sticky-text',
    },
  );

  for (const value of [
    null,
    {},
    { key: '' },
    { key: 'x', value: 16 },
    { key: 'x', value: 'raw', extra: true },
  ]) {
    assert.throws(
      () => parseNativeSessionStorageItemRequest(value),
      /native runtime protocol/i,
    );
  }
});

test('native runtime protocol validates one atomic accessible-control activation', () => {
  assert.deepEqual(
    parseNativeAccessibleControlActivationRequest({
      controlName: 'Prepare E2E scenario: empty',
      textInput: {
        name: 'E2E viewport precondition',
        value: '{"x":0,"y":0,"scale":1}',
      },
    }),
    {
      controlName: 'Prepare E2E scenario: empty',
      textInput: {
        name: 'E2E viewport precondition',
        value: '{"x":0,"y":0,"scale":1}',
      },
    },
  );
  assert.deepEqual(
    parseNativeAccessibleControlActivationRequest({
      controlName: 'Prepare E2E scenario: empty',
      textInput: null,
    }),
    {
      controlName: 'Prepare E2E scenario: empty',
      textInput: null,
    },
  );

  for (const value of [
    null,
    {},
    { controlName: '', textInput: null },
    { controlName: 'control', textInput: {} },
    {
      controlName: 'control',
      textInput: { name: 'input', value: 1 },
    },
    {
      controlName: 'control',
      textInput: null,
      extra: true,
    },
  ]) {
    assert.throws(
      () => parseNativeAccessibleControlActivationRequest(value),
      /native runtime protocol/i,
    );
  }
});

test('native runtime protocol validates an exact accessible-control scroll target', () => {
  assert.deepEqual(
    parseNativeAccessibleControlScrollRequest({
      controlName: 'Effect 1 details',
      x: 1065,
      y: 950,
    }),
    { controlName: 'Effect 1 details', x: 1065, y: 950 },
  );

  for (const value of [
    null,
    { controlName: 'Effect 1 details', x: 1065 },
    { controlName: '', x: 1065, y: 950 },
    { controlName: 'Effect 1 details', x: Number.NaN, y: 950 },
    { controlName: 'Effect 1 details', x: 1065, y: 950, extra: true },
  ]) {
    assert.throws(
      () => parseNativeAccessibleControlScrollRequest(value),
      /native runtime protocol/i,
    );
  }
});

test('native runtime protocol parses a correlated accessible-control value', () => {
  assert.deepEqual(
    parseNativeAccessibleControlValue({
      ...base,
      command: 'read_accessible_control_value',
      controlName: 'Font family',
      value: 'Inter',
    }),
    {
      ...base,
      command: 'read_accessible_control_value',
      controlName: 'Font family',
      value: 'Inter',
    },
  );

  for (const value of [
    null,
    {
      ...base,
      command: 'read_accessible_control_value',
      controlName: '',
      value: 'Inter',
    },
    {
      ...base,
      command: 'read_accessible_control_value',
      controlName: 'Font family',
      value: 16,
    },
  ]) {
    assert.throws(
      () => parseNativeAccessibleControlValue(value),
      /native runtime protocol/i,
    );
  }
});

test('native runtime protocol keeps read and write fault state explicit', () => {
  assert.deepEqual(
    parseNativeSessionStorageFaults({
      ...base,
      command: 'enable_session_storage_faults',
      read: true,
      write: false,
    }),
    {
      ...base,
      command: 'enable_session_storage_faults',
      read: true,
      write: false,
    },
  );
  assert.deepEqual(
    parseNativeSessionStorageFaults({
      ...base,
      command: 'restore_session_storage_faults',
      read: false,
      write: false,
    }),
    {
      ...base,
      command: 'restore_session_storage_faults',
      read: false,
      write: false,
    },
  );
});

test('native runtime protocol rejects inexact or cross-command responses', () => {
  for (const value of [
    null,
    { ...base, command: 'runtime_identity', bootId: 'boot-1', extra: true },
    { ...base, command: 'runtime_identity', bootId: ' ' },
    {
      ...base,
      command: 'runtime_identity',
      bootId: 'boot-1',
      protocolVersion: 2,
    },
    { ...base, command: 'reload_main_webview' },
  ]) {
    assert.throws(
      () => parseNativeRuntimeIdentity(value),
      /native runtime protocol/i,
    );
  }

  assert.throws(
    () =>
      parseNativeRuntimeAck(
        { ...base, command: 'set_session_storage_item' },
        'remove_session_storage_item',
      ),
    /remove_session_storage_item/i,
  );
});
