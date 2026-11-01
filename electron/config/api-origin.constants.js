/**
 * BCAMS Desktop — API Origin Constants
 *
 * Single authoritative source of truth for the default unpackaged development API origin.
 * Default is aligned with backend PORT=3000.
 */
const constants = require('./api-origin.constants.json');

const DEFAULT_DEV_API_ORIGIN = constants.DEFAULT_DEV_API_ORIGIN;

module.exports = {
  DEFAULT_DEV_API_ORIGIN,
};
