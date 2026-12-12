/**
 * Worker-preview bootstrap: the one module preview.html adds ahead of the
 * stock entry tag. The runtime's optional source stage owns the pre-Cordis
 * chooser; the unchanged Host connector then owns the Worker handshake.
 * Everything after those calls is the served startup chain verbatim.
 */
const disposeSym = Symbol.for('Symbol.dispose')
const asyncDisposeSym = Symbol.for('Symbol.asyncDispose')
if (!('dispose' in Symbol)) {
  Object.defineProperty(Symbol, 'dispose', { value: disposeSym })
}
if (!('asyncDispose' in Symbol)) {
  Object.defineProperty(Symbol, 'asyncDispose', { value: asyncDisposeSym })
}

import DshWorker from '@deepseek-ai/dsh-experimental-webworker-runtime/worker?worker'
import {
  chooseWorkerHostSource, connectWorkerHost, IMAGE_FILE_NAME,
} from '@deepseek-ai/dsh-experimental-webworker-runtime/client'

const image = `preview/${IMAGE_FILE_NAME}`
const hasExplicitFixture = typeof location !== 'undefined' && new URLSearchParams(location.search).has('fixture')
const overlays = hasExplicitFixture
  ? (await chooseWorkerHostSource({ image })).overlays
  : []
await connectWorkerHost(new DshWorker({ name: 'dsh-host' }), { image, overlays })
