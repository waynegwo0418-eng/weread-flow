import type { RuntimeMessage } from '../shared/types';
import {
  explainTextOnDemand,
  generateChapterCompanion,
  testAIConnection,
} from './ai-enhancer';

chrome.runtime.onMessage.addListener((message: RuntimeMessage, _sender, sendResponse) => {
  if (message.type === 'WEREAD_FLOW_AI_TEST') {
    testAIConnection(message.ai)
      .then((res) => sendResponse(res))
      .catch((err) =>
        sendResponse({
          ok: false,
          message: err instanceof Error ? err.message : String(err),
        })
      );
    return true;
  }

  if (message.type === 'WEREAD_FLOW_AI_EXPLAIN') {
    explainTextOnDemand(message.text, message.context, message.ai)
      .then((res) => sendResponse({ ok: true, ...res }))
      .catch((err) =>
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      );
    return true;
  }

  if (message.type === 'WEREAD_FLOW_AI_COMPANION') {
    generateChapterCompanion({
      chapterKey: message.chapterKey,
      bookTitle: message.bookTitle,
      chapterTitle: message.chapterTitle,
      genre: message.genre,
      units: message.units,
      ai: message.ai,
      forceRefresh: message.forceRefresh,
    })
      .then((res) => sendResponse({ ok: true, ...res }))
      .catch((err) =>
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      );
    return true;
  }

  return false;
});
