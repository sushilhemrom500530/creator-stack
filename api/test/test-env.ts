// Tests use their own secrets, never the ones in .env.
process.env.JWT_SECRET ||= 'unit-test-jwt';
process.env.COOKIE_SECRET ||= 'unit-test-cookie';
