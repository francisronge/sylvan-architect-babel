import { ParseApiError } from './babelParser/error.js';
import { normalizeParseBundle } from './babelParser/parseNormalization.js';
import { parseModelJsonDetailed } from './babelParser/modelJson.js';
import { createParseRoutes } from './babelParser/parseRoutes.js';
import { waitUntil } from '@vercel/functions';
import { readHeldResponses } from './heldResponses.js';

export { ParseApiError } from './babelParser/error.js';

export const { parseSentenceWithResearchModel, startParseTicket, findStartedParse, checkParseTicket } = createParseRoutes({
  ParseApiError,
  normalizeParseBundle,
  parseModelJsonDetailed,
  held: readHeldResponses(process.env),
  // Vercel keeps the instance for this promise; elsewhere the process outlives its request.
  keepAlive: waitUntil
});
