/**
 * Opt-in debug handle (append ?debug to the URL). Exposes live engine objects
 * on window.__contour for console inspection and automated browser tests.
 */
import { getAudioContext } from './audio/decoder';
import * as demo from './audio/demo';
import { player } from './audio/playback/engine';
import { previewSynth } from './audio/previewSynth';
import { rollHandle } from './components/roll/PianoRoll';
import { viewport } from './roll/viewport';
import { liveDownloadUrls } from './lib/download';
import * as editing from './services/editing';
import * as exporter from './services/exporter';
import * as project from './services/project';
import * as session from './services/session';
import * as liveMic from './services/liveMic';
import { micEngine } from './live/micPitch';
import { useStudio } from './state/store';

if (new URLSearchParams(location.search).has('debug')) {
  (window as unknown as Record<string, unknown>).__contour = { player, viewport, previewSynth, rollHandle, getAudioContext, useStudio, editing, exporter, project, session, demo, liveMic, micEngine, liveDownloadUrls };
}
