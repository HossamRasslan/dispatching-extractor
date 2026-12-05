// Explicit Vercel function route for Live Trips extraction.
// Reuse the shared authenticated API handler to preserve session and error handling.
module.exports = require('../../api/[...route]');
