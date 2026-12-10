const errorHandler = require('../../../middleware/errorHandler');
const { NotFoundError } = require('../../../utils/errors');

describe('Centralized Error Handler Middleware (Unit Tests)', () => {
  let req, res, next;

  beforeEach(() => {
    req = { method: 'GET', originalUrl: '/api/test' };
    res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    };
    next = jest.fn();
  });

  it('should handle AppError instances properly', () => {
    const error = new NotFoundError('Item not found');
    errorHandler(error, req, res, next);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        message: 'Item not found',
        msg: 'Item not found',
        statusCode: 404,
        errors: [{ field: 'general', message: 'Item not found' }],
      })
    );
  });

  it('should format Mongoose CastError into 400 Bad Request', () => {
    const castError = {
      name: 'CastError',
      path: '_id',
      value: 'invalid-id-123',
    };

    errorHandler(castError, req, res, next);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        statusCode: 400,
        message: expect.stringContaining("Invalid ID format for field '_id'"),
      })
    );
  });

  it('should format MongoServerError code 11000 duplicate key into 409 Conflict', () => {
    const duplicateError = {
      name: 'MongoServerError',
      code: 11000,
      keyValue: { email: 'test@example.com' },
    };

    errorHandler(duplicateError, req, res, next);

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        statusCode: 409,
        message: "A record with email 'test@example.com' already exists",
      })
    );
  });

  it('should format Mongoose ValidationError into 400 Bad Request', () => {
    const validationError = {
      name: 'ValidationError',
      errors: {
        amount: { path: 'amount', message: 'Amount is required' },
      },
    };

    errorHandler(validationError, req, res, next);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        statusCode: 400,
        message: 'Amount is required',
      })
    );
  });

  it('should format JWT TokenExpiredError into 401 Unauthorized', () => {
    const jwtError = { name: 'TokenExpiredError' };

    errorHandler(jwtError, req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        statusCode: 401,
        message: 'Authentication token has expired',
      })
    );
  });

  it('should fallback to 500 for generic runtime exceptions', () => {
    const genericError = new Error('Unexpected database disconnection');

    // Spy on console.error to keep test output clean
    const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    errorHandler(genericError, req, res, next);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        statusCode: 500,
        message: expect.any(String),
      })
    );

    consoleSpy.mockRestore();
  });

  it('should format MulterError LIMIT_FILE_SIZE into 413 Payload Too Large', () => {
    const multerErr = Object.assign(new Error('File too large'), {
      name: 'MulterError',
      code: 'LIMIT_FILE_SIZE',
    });

    errorHandler(multerErr, req, res, next);

    expect(res.status).toHaveBeenCalledWith(413);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        statusCode: 413,
      })
    );
  });

  it('should format other MulterError codes and malformed multipart errors into 400 Bad Request', () => {
    const fieldErr = Object.assign(new Error('Unexpected field'), {
      name: 'MulterError',
      code: 'LIMIT_UNEXPECTED_FILE',
    });
    errorHandler(fieldErr, req, res, next);
    expect(res.status).toHaveBeenCalledWith(400);

    res.status.mockClear();
    const boundaryErr = new Error('Multipart: Boundary not found');
    errorHandler(boundaryErr, req, res, next);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it('T1 (Phase A2-5a): should classify entity.parse.failed (400), entity.too.large (413), and BSONError (400)', () => {
    const parseErr = Object.assign(new SyntaxError('Unexpected token } in JSON'), {
      type: 'entity.parse.failed',
      status: 400,
      body: '{invalid',
    });
    errorHandler(parseErr, req, res, next);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        statusCode: 400,
        message: 'Malformed JSON payload in request body',
      })
    );

    res.status.mockClear();
    res.json.mockClear();
    const tooLargeErr = Object.assign(new Error('request entity too large'), {
      type: 'entity.too.large',
      status: 413,
    });
    errorHandler(tooLargeErr, req, res, next);
    expect(res.status).toHaveBeenCalledWith(413);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        statusCode: 413,
      })
    );

    res.status.mockClear();
    res.json.mockClear();
    const bsonErr = Object.assign(new Error('input must be a 24 character hex string'), {
      name: 'BSONError',
    });
    errorHandler(bsonErr, req, res, next);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        statusCode: 400,
        message: 'Invalid identifier format',
      })
    );
  });
});
