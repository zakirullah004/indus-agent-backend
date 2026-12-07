/**
 * Centralized Error Handling Middleware
 * Ensures all unhandled errors return safe, predictable JSON schemas
 * without leaking internal stack traces, database strings, or provider details.
 */
export function errorHandler(err, req, res, next) {
  const statusCode = err.statusCode || err.status || 500;

  // Log diagnostic error on server only
  console.error(`[Unhandled Error] ${statusCode} - ${err.name || 'Error'}: ${err.message}`);
  if (err.stack && process.env.NODE_ENV !== 'production') {
    console.error(err.stack);
  }

  // Handle malformed JSON body from express.json()
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return res.status(400).json({
      success: false,
      error: 'SyntaxError',
      message: 'Invalid JSON payload received in request body',
    });
  }

  // Handle client errors (4xx) safely
  if (statusCode >= 400 && statusCode < 500) {
    return res.status(statusCode).json({
      success: false,
      error: err.name || 'BadRequest',
      message: err.message || 'Invalid request',
    });
  }

  // Server errors (5xx): Never expose internal error messages, stack traces, or endpoints
  return res.status(statusCode).json({
    success: false,
    error: 'InternalServerError',
    message: 'An internal server error occurred. Please try again later.',
  });
}
