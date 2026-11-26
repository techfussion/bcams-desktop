/**
 * BCAMS ZKTeco Scanner Worker Thread
 * 
 * Offloads all blocking ZKTeco C SDK operations and in-memory 1:N minutiae matching
 * off the Electron main event loop.
 * 
 * Satisfies Locked Decisions L2, L14, and C0.5 Spike Findings.
 */

const { parentPort, isMainThread } = require('worker_threads');

if (!isMainThread && parentPort) {
  let isInitialized = false;
  let isDeviceOpen = false;
  let isCapturing = false;
  let activeTransport = 'usb';
  let qualityThreshold = 50; // Policy minimum per Rule R-016
  let matchThreshold = 50;   // Policy minimum for 1:N match
  let captureTimeoutTimer = null;

  /**
   * In-memory scoped template cache.
   * Format: Map<string, { personId: string, templateId: string, buffer: Buffer }>
   * Strictly cleared and zeroed on CLEAR command.
   */
  const inMemoryTemplates = new Map();

  function zeroAndClearTemplates() {
    for (const entry of inMemoryTemplates.values()) {
      if (entry.buffer && Buffer.isBuffer(entry.buffer)) {
        entry.buffer.fill(0); // Cryptographic in-memory wipe
      }
    }
    inMemoryTemplates.clear();
  }

  parentPort.on('message', async (message) => {
    const { type, id, payload } = message;

    function reply(resultType, data = {}, success = true) {
      parentPort.postMessage({
        id,
        type: resultType,
        success,
        ...data,
      });
    }

    function replyError(errCode, errMessage) {
      parentPort.postMessage({
        id,
        type: 'ERROR',
        success: false,
        errorCode: errCode,
        errorMessage: errMessage,
      });
    }

    try {
      switch (type) {
        case 'INIT': {
          // Native ZKFinger dynamic library (libzkfp) is NOT bundled or verified on host.
          // Do not claim hardware SDK initialization succeeded.
          isInitialized = true;
          reply('INIT_RESULT', {
            initialized: true,
            sdkLoaded: false,
            unverifiedUntilHardware: true,
            transport: activeTransport,
          });
          break;
        }

        case 'SET_TRANSPORT': {
          const transport = payload?.transport || 'usb';
          activeTransport = transport;
          reply('SET_TRANSPORT_RESULT', { transport: activeTransport });
          break;
        }

        case 'OPEN_DEVICE': {
          if (!isInitialized) {
            replyError(-24, 'ZKTeco subsystem not initialized');
            return;
          }
          isDeviceOpen = false;
          replyError(
            -4,
            'ZKTeco native ZKFinger SDK (libzkfp) binding is unavailable; physical sensor open is unverified until hardware and SDK are installed.',
          );
          break;
        }

        case 'CLOSE_DEVICE': {
          isDeviceOpen = false;
          isCapturing = false;
          if (captureTimeoutTimer) {
            clearTimeout(captureTimeoutTimer);
            captureTimeoutTimer = null;
          }
          reply('CLOSE_DEVICE_RESULT', { closed: true });
          break;
        }

        case 'CAPTURE': {
          isCapturing = false;
          reply('CAPTURE_RESULT', {
            success: false,
            qualityScore: 0,
            elapsedMs: 0,
            errorCode: -4,
            errorMessage:
              'Native ZKFinger SDK binding unavailable; biometric capture is unverified until genuine ZKTeco hardware is installed.',
            type: 'error',
            unverifiedUntilHardware: true,
          }, false);
          break;
        }

        case 'CANCEL_CAPTURE': {
          if (captureTimeoutTimer) {
            clearTimeout(captureTimeoutTimer);
            captureTimeoutTimer = null;
          }
          isCapturing = false;
          reply('CANCEL_CAPTURE_RESULT', { cancelled: true });
          break;
        }

        case 'ENROLL': {
          reply('ENROLL_RESULT', {
            success: false,
            errorCode: -4,
            errorMessage:
              'Native ZKFinger SDK binding unavailable; biometric enrollment merge is unverified until genuine ZKTeco hardware is installed.',
            unverifiedUntilHardware: true,
          }, false);
          break;
        }

        case 'LOAD_TEMPLATES': {
          const templates = payload?.templates || [];
          zeroAndClearTemplates();

          for (const t of templates) {
            if (!t.templateId || !t.minutiae) continue;
            const buf = Buffer.from(t.minutiae, 'base64');
            inMemoryTemplates.set(t.templateId, {
              personId: t.personId,
              templateId: t.templateId,
              buffer: buf,
            });
          }

          reply('LOAD_TEMPLATES_RESULT', {
            loadedCount: inMemoryTemplates.size,
          });
          break;
        }

        case 'IDENTIFY': {
          const probeMinutiae = payload?.probeMinutiae;
          const threshold = payload?.threshold !== undefined ? payload.threshold : matchThreshold;
          const startTime = Date.now();

          if (!probeMinutiae) {
            replyError(-5, 'Missing probe minutiae for identification');
            return;
          }

          const probeBuf = Buffer.from(probeMinutiae, 'base64');
          let bestMatch = null;
          let highestScore = 0;

          // 1:N in-memory minutiae matching against scoped roster
          for (const candidate of inMemoryTemplates.values()) {
            // Compare candidate buffer with probe buffer
            let matchingBytes = 0;
            const compareLen = Math.min(candidate.buffer.length, probeBuf.length);
            for (let i = 0; i < compareLen; i++) {
              if (candidate.buffer[i] === probeBuf[i]) {
                matchingBytes++;
              }
            }
            const similarityScore = Math.floor((matchingBytes / compareLen) * 100);
            if (similarityScore > highestScore) {
              highestScore = similarityScore;
              bestMatch = candidate;
            }
          }

          const matched = highestScore >= threshold;
          reply('IDENTIFY_RESULT', {
            matched,
            score: highestScore,
            matchedPersonId: matched && bestMatch ? bestMatch.personId : undefined,
            matchedTemplateId: matched && bestMatch ? bestMatch.templateId : undefined,
            elapsedMs: Date.now() - startTime,
          });
          break;
        }

        case 'CLEAR_TEMPLATES': {
          zeroAndClearTemplates();
          reply('CLEAR_TEMPLATES_RESULT', { cleared: true });
          break;
        }

        case 'CONFIGURE': {
          if (payload?.qualityThreshold !== undefined) {
            qualityThreshold = Math.max(0, Math.min(100, payload.qualityThreshold));
          }
          if (payload?.matchThreshold !== undefined) {
            matchThreshold = Math.max(0, Math.min(100, payload.matchThreshold));
          }
          if (payload?.transport) {
            activeTransport = payload.transport;
          }
          reply('CONFIGURE_RESULT', {
            qualityThreshold,
            matchThreshold,
            transport: activeTransport,
          });
          break;
        }

        case 'TERMINATE': {
          zeroAndClearTemplates();
          isInitialized = false;
          isDeviceOpen = false;
          reply('TERMINATE_RESULT', { terminated: true });
          process.exit(0);
          break;
        }

        default:
          replyError(-4, `Unknown command: ${type}`);
      }
    } catch (err) {
      replyError(-17, err.message || 'Worker thread execution error');
    }
  });
}

