'use strict';

const os = require('os');
const path = require('path');

// Tests always run against TEST_DB_NAME (see src/config). Set before any module reads the configuration.
process.env.NODE_ENV = 'test';
// Uploaded test files go to a temporary directory, never the real UPLOAD_DIR.
process.env.UPLOAD_DIR = path.join(os.tmpdir(), 'ricemill-test-uploads');
