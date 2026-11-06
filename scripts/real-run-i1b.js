/**
 * BCAMS Desktop — Chunk I1b Real-Run Verification Script
 *
 * Verifies live B1a code endpoints against running NestJS container (http://127.0.0.1:3000):
 * - POST /auth/redeem-code
 * - POST /auth/codes/issue
 * - POST /auth/codes/bulk-issue
 *
 * Validates request/response contracts against docs/openapi.json.
 *
 * Scenarios tested per Task 9:
 * a. INVITED account activation (invited_student_dev / CSC/2021/099) with code ACTV-STUD-2026 -> login with new password.
 * b. HOD login (hod_csc_dev) -> step-up -> issue code for student in dept (student_capturer_dev) -> redeem code -> login.
 * c. Reset code for ACTIVE account (lecturer_csc_dev / STF_LEC_002) -> redeem code -> login with new password.
 * d. HOD issuance refusals:
 *    - Student in another department (AM_MAT_1792653054018) -> 403 Forbidden
 *    - Super Admin (superadmin_dev) -> 403 Forbidden
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const BASE_URL = 'http://127.0.0.1:3000';
const OPENAPI_PATH = path.resolve(__dirname, '../docs/openapi.json');

if (!fs.existsSync(OPENAPI_PATH)) {
  throw new Error(`OpenAPI specification file missing at: ${OPENAPI_PATH}`);
}
const openApiDoc = JSON.parse(fs.readFileSync(OPENAPI_PATH, 'utf8'));

function validateOpenApiEndpoint(endpoint, method, status, body) {
  const normMethod = method.toLowerCase();
  const pathKey = endpoint.split('?')[0];
  const pathItem = openApiDoc.paths[pathKey];
  if (!pathItem) {
    throw new Error(`[OPENAPI ERROR] Endpoint "${pathKey}" does not exist in openapi.json!`);
  }
  const op = pathItem[normMethod];
  if (!op) {
    throw new Error(`[OPENAPI ERROR] Method "${method}" for "${pathKey}" does not exist in openapi.json!`);
  }

  if (endpoint === '/auth/redeem-code') {
    if (status === 200) {
      if (typeof body.message !== 'string') {
        throw new Error('[OPENAPI ERROR] /auth/redeem-code must return a message string!');
      }
      if (typeof body.username !== 'string') {
        throw new Error('[OPENAPI ERROR] /auth/redeem-code must return a username string!');
      }
      if (body.accessToken !== undefined || body.refreshToken !== undefined) {
        throw new Error('[SECURITY VIOLATION] /auth/redeem-code must NOT return auth tokens!');
      }
    }
  }

  if (endpoint === '/auth/codes/issue') {
    if (status === 200 || status === 201) {
      if (typeof body.code !== 'string') {
        throw new Error('[OPENAPI ERROR] /auth/codes/issue response missing code string!');
      }
      if (typeof body.expiresAt !== 'string') {
        throw new Error('[OPENAPI ERROR] /auth/codes/issue response missing expiresAt string!');
      }
      if (typeof body.isReset !== 'boolean') {
        throw new Error('[OPENAPI ERROR] /auth/codes/issue response missing isReset boolean!');
      }
    }
  }

  if (endpoint === '/auth/codes/bulk-issue') {
    if (status === 200 || status === 201) {
      if (typeof body.count !== 'number' || !Array.isArray(body.results)) {
        throw new Error('[OPENAPI ERROR] /auth/codes/bulk-issue response must have count and results array!');
      }
    }
  }
}

async function request(endpoint, options = {}) {
  const method = options.method || 'GET';
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };

  const url = `${BASE_URL}${endpoint}`;
  console.log(`\n>>> [WIRE REQ] ${method} ${url}`);
  if (options.body) {
    console.log(`    Body: ${JSON.stringify(options.body)}`);
  }

  const res = await fetch(url, {
    method,
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  const rawText = await res.text();
  let body = null;
  try {
    body = JSON.parse(rawText);
  } catch {
    body = rawText;
  }

  console.log(`<<< [WIRE RES] HTTP ${res.status} ${res.statusText}`);
  console.log(`    Body: ${JSON.stringify(body, null, 2)}`);

  validateOpenApiEndpoint(endpoint, method, res.status, body);

  return { status: res.status, headers: res.headers, body };
}

async function runRealVerification() {
  console.log('================================================================');
  console.log('BCAMS DESKTOP — CHUNK I1b REAL-RUN AUTH CONTRACT VERIFICATION');
  console.log(`Target: ${BASE_URL} (NestJS Docker stack)`);
  console.log(`OpenAPI: ${OPENAPI_PATH}`);
  console.log('================================================================');

  // Reseed dev-auth to guarantee clean starting state
  console.log('\n[PRE-FLIGHT] Reseeding backend dev-auth accounts...');
  execSync('cd ../bcams-be && npm run seed:dev-auth', { stdio: 'inherit' });
  console.log('[PRE-FLIGHT] Dev-auth accounts seeded successfully.');

  // ──────────────────────────────────────────────────────────────────────────
  // SCENARIO A: INVITED Account Activation & Subsequent Login
  // ──────────────────────────────────────────────────────────────────────────
  console.log('\n--- SCENARIO A: INVITED Account Activation & Subsequent Login ---');
  console.log('Target: invited_student_dev (Matric: CSC/2021/099, Seed Code: ACTV-STUD-2026)');

  const activateRes = await request('/auth/redeem-code', {
    method: 'POST',
    body: {
      identifier: 'CSC/2021/099',
      code: 'ACTV-STUD-2026',
      newPassword: 'ChisomNwosu2026!',
    },
  });

  if (activateRes.status !== 200) {
    throw new Error(`Scenario A activation failed with status ${activateRes.status}`);
  }
  console.log('[SCENARIO A CHECK] Activation redeemed successfully. Verifying tokens NOT emitted:');
  console.log('  accessToken:', activateRes.body.accessToken === undefined ? 'NONE (Correct)' : 'VIOLATION');
  console.log('  refreshToken:', activateRes.body.refreshToken === undefined ? 'NONE (Correct)' : 'VIOLATION');

  // Login with newly activated password
  console.log('Logging in with newly activated credentials...');
  const stuLoginRes = await request('/auth/login', {
    method: 'POST',
    body: {
      usernameOrEmail: 'invited_student_dev',
      password: 'ChisomNwosu2026!',
    },
  });

  if (stuLoginRes.status !== 200 || !stuLoginRes.body.accessToken) {
    throw new Error(`Scenario A login with new password failed! Status: ${stuLoginRes.status}`);
  }
  console.log(`[SCENARIO A SUCCESS] Student logged in successfully. User ID: ${stuLoginRes.body.user?.id}, Role: ${stuLoginRes.body.user?.role}`);

  // ──────────────────────────────────────────────────────────────────────────
  // SCENARIO B: HOD Login -> Step-Up -> Issue Student Code -> Redeem & Login
  // ──────────────────────────────────────────────────────────────────────────
  console.log('\n--- SCENARIO B: HOD Issuance for Student in Department ---');
  console.log('Target: HOD hod_csc_dev issuing for student student_capturer_dev (CSC/2021/001)');

  const hodLoginRes = await request('/auth/login', {
    method: 'POST',
    body: {
      usernameOrEmail: 'hod_csc_dev',
      password: 'Password123!',
    },
  });
  if (hodLoginRes.status !== 200) {
    throw new Error(`HOD login failed with status ${hodLoginRes.status}`);
  }
  const hodAccessToken = hodLoginRes.body.accessToken;

  // Attempt code issuance WITHOUT step-up -> Must be refused with 403 / STEP_UP_REQUIRED
  console.log('Verifying step-up enforcement on POST /auth/codes/issue:');
  const nonElevatedIssueRes = await request('/auth/codes/issue', {
    method: 'POST',
    headers: { Authorization: `Bearer ${hodAccessToken}` },
    body: { username: 'student_capturer_dev' },
  });
  if (nonElevatedIssueRes.status !== 403 || !JSON.stringify(nonElevatedIssueRes.body).includes('STEP_UP_REQUIRED')) {
    throw new Error(`Expected STEP_UP_REQUIRED on /auth/codes/issue without elevation! Got: ${nonElevatedIssueRes.status}`);
  }
  console.log('[SCENARIO B CHECK] Step-up requirement correctly enforced (403 STEP_UP_REQUIRED).');

  // Step-Up Elevation
  console.log('Performing HOD step-up re-authentication...');
  const hodStepUpRes = await request('/auth/step-up', {
    method: 'POST',
    headers: { Authorization: `Bearer ${hodAccessToken}` },
    body: { password: 'Password123!' },
  });
  if (hodStepUpRes.status !== 200 || !hodStepUpRes.body.stepUpToken) {
    throw new Error(`HOD step-up failed! Status: ${hodStepUpRes.status}`);
  }
  const elevatedHodToken = hodStepUpRes.body.stepUpToken;
  console.log('[SCENARIO B CHECK] Elevated stepUpToken acquired.');

  // Issue code with elevated token
  console.log('Finding student in department (CSC/2021/001) to get personId...');
  const stuSearchRes = await request('/students?search=CSC/2021/001', {
    method: 'GET',
    headers: { Authorization: `Bearer ${elevatedHodToken}` },
  });
  const cscStudent = stuSearchRes.body[0];
  if (!cscStudent || !cscStudent.personId) {
    throw new Error('Could not find student record for CSC/2021/001');
  }
  console.log(`[SCENARIO B CHECK] Found student personId: ${cscStudent.personId}`);

  console.log('Issuing code for student in department...');
  const issueStudentRes = await request('/auth/codes/issue', {
    method: 'POST',
    headers: { Authorization: `Bearer ${elevatedHodToken}` },
    body: { personId: cscStudent.personId },
  });
  if (issueStudentRes.status !== 200 && issueStudentRes.status !== 201) {
    throw new Error(`HOD issue code failed with status ${issueStudentRes.status}`);
  }
  const issuedStudentCode = issueStudentRes.body.code;
  console.log(`[SCENARIO B CHECK] Code issued: ${issuedStudentCode}, isReset: ${issueStudentRes.body.isReset}`);

  // Redeem issued code
  console.log('Student redeeming newly issued code...');
  const redeemStudentRes = await request('/auth/redeem-code', {
    method: 'POST',
    body: {
      identifier: 'CSC/2021/001',
      code: issuedStudentCode,
      newPassword: 'TundeBakare2026!',
    },
  });
  if (redeemStudentRes.status !== 200) {
    throw new Error(`Student redeem failed with status ${redeemStudentRes.status}`);
  }
  console.log('[SCENARIO B CHECK] Code redeemed successfully.');

  // Student logs in with new password
  const stuCapturerLoginRes = await request('/auth/login', {
    method: 'POST',
    body: {
      usernameOrEmail: 'student_capturer_dev',
      password: 'TundeBakare2026!',
    },
  });
  if (stuCapturerLoginRes.status !== 200 || !stuCapturerLoginRes.body.accessToken) {
    throw new Error(`Student capturer login failed with status ${stuCapturerLoginRes.status}`);
  }
  console.log(`[SCENARIO B SUCCESS] Student logged in with new password. Account ID: ${stuCapturerLoginRes.body.user?.id}`);

  // ──────────────────────────────────────────────────────────────────────────
  // SCENARIO C: Password Reset for ACTIVE Account (lecturer_csc_dev)
  // ──────────────────────────────────────────────────────────────────────────
  console.log('\n--- SCENARIO C: Password Reset Code for ACTIVE Account ---');
  console.log('Target: lecturer_csc_dev (Staff: STF_LEC_002, Seed Reset Code: RSTC-LECT-2026)');

  const lecResetRes = await request('/auth/redeem-code', {
    method: 'POST',
    body: {
      identifier: 'STF_LEC_002',
      code: 'RSTC-LECT-2026',
      newPassword: 'AminaBello2026!',
    },
  });
  if (lecResetRes.status !== 200) {
    throw new Error(`Scenario C lecturer reset failed with status ${lecResetRes.status}`);
  }
  console.log('[SCENARIO C CHECK] Lecturer password reset redeemed successfully.');

  // Login with new password
  const lecLoginRes = await request('/auth/login', {
    method: 'POST',
    body: {
      usernameOrEmail: 'lecturer_csc_dev',
      password: 'AminaBello2026!',
    },
  });
  if (lecLoginRes.status !== 200 || !lecLoginRes.body.accessToken) {
    throw new Error(`Lecturer login with new password failed! Status: ${lecLoginRes.status}`);
  }
  console.log(`[SCENARIO C SUCCESS] Lecturer logged in successfully. User: ${lecLoginRes.body.user?.email}`);

  // ──────────────────────────────────────────────────────────────────────────
  // SCENARIO D: HOD Issuance Refusals (Cross-Department & Super Admin)
  // ──────────────────────────────────────────────────────────────────────────
  console.log('\n--- SCENARIO D: HOD Issuance Refusals ---');

  // Refusal 1: Student in another department
  // Get personId for AM_MAT_1792653054018 from DB or known seed
  console.log('D.1: HOD attempting to issue code for student in another department...');
  // We can lookup an out-of-department student personId using superadmin or direct DB query
  const otherPersonId = execSync(
    `cd ../bcams-be && npx ts-node -e "
      import { PrismaClient } from '@prisma/client';
      const p = new PrismaClient();
      p.student.findFirst({ where: { matricNumber: 'AM_MAT_1792653054018' }, select: { personId: true } })
        .then(s => console.log(s?.personId || ''))
        .finally(() => p.\\$disconnect());
    "`
  ).toString().trim();

  const crossDeptRes = await request('/auth/codes/issue', {
    method: 'POST',
    headers: { Authorization: `Bearer ${elevatedHodToken}` },
    body: { personId: otherPersonId },
  });
  if (crossDeptRes.status !== 403) {
    throw new Error(`Expected 403 Forbidden for cross-department student! Got: ${crossDeptRes.status}`);
  }
  console.log(`[SCENARIO D.1 SUCCESS] Server cleanly refused cross-department issuance with HTTP ${crossDeptRes.status}: ${JSON.stringify(crossDeptRes.body.message || crossDeptRes.body)}`);

  // Refusal 2: Super Administrator (superadmin_dev)
  console.log('\nD.2: HOD attempting to issue code for Super Administrator (superadmin_dev)...');
  const saAccountId = execSync(
    `cd ../bcams-be && npx ts-node -e "
      import { PrismaClient } from '@prisma/client';
      const p = new PrismaClient();
      p.userAccount.findUnique({ where: { username: 'superadmin_dev' }, select: { id: true } })
        .then(a => console.log(a?.id || ''))
        .finally(() => p.\\$disconnect());
    "`
  ).toString().trim();

  const saRefusalRes = await request('/auth/codes/issue', {
    method: 'POST',
    headers: { Authorization: `Bearer ${elevatedHodToken}` },
    body: { accountId: saAccountId },
  });
  if (saRefusalRes.status !== 403) {
    throw new Error(`Expected 403 Forbidden for HOD issuing Super Admin code! Got: ${saRefusalRes.status}`);
  }
  console.log(`[SCENARIO D.2 SUCCESS] Server cleanly refused Super Admin issuance with HTTP 403: ${JSON.stringify(saRefusalRes.body.message || saRefusalRes.body)}`);

  console.log('\n================================================================');
  console.log('ALL CHUNK I1b REAL-RUN SCENARIOS VERIFIED SUCCESSFULLY!');
  console.log('================================================================');
}

runRealVerification()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('\n[REAL RUN FAILURE]', err);
    process.exit(1);
  });
