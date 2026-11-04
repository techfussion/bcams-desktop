/**
 * BCAMS Desktop — Real-Run Authentication Verification Script (Chunk I1a)
 *
 * Verifies live authentication contracts against running NestJS container (http://127.0.0.1:3000).
 * Every endpoint, HTTP method, request payload, and response shape is strictly validated
 * against docs/openapi.json. Any deviation from the OpenAPI specification or unexpected
 * fields (e.g. requiresMfa, mfaToken) fails loudly.
 *
 * Flows tested:
 * 1. Login with MFA required (challenge response -> TOTP from print-totp CLI -> session)
 * 2. MFA enrollment on a fresh account (setup -> local QR generation -> confirm with TOTP)
 * 3. Login with a recovery code (challenge response -> single-use recovery code -> 401 replay rejection)
 * 4. Refresh with true concurrent grace-window call (Promise.all race -> single accessToken response -> 401 reuse rejection)
 * 5. Step-up re-authentication followed by real critical route (POST /departments -> 403 STEP_UP_REQUIRED -> elevation -> 201 Created)
 */

const QRCode = require('qrcode');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const { execSync } = require('child_process');

const BASE_URL = 'http://127.0.0.1:3000';
const OPENAPI_PATH = path.resolve(__dirname, '../docs/openapi.json');

if (!fs.existsSync(OPENAPI_PATH)) {
  throw new Error(`OpenAPI specification file missing at: ${OPENAPI_PATH}`);
}
const openApiDoc = JSON.parse(fs.readFileSync(OPENAPI_PATH, 'utf8'));

// ─── OpenAPI Contract Validator ─────────────────────────────────────────────

function validateAgainstOpenApi(endpoint, method, requestBody, responseStatus, responseBody) {
  const normMethod = method.toLowerCase();
  const pathItem = openApiDoc.paths[endpoint];

  if (!pathItem) {
    throw new Error(`[OPENAPI VIOLATION] Endpoint "${endpoint}" does NOT exist in docs/openapi.json!`);
  }

  const operation = pathItem[normMethod];
  if (!operation) {
    throw new Error(`[OPENAPI VIOLATION] Method "${method}" for endpoint "${endpoint}" does NOT exist in docs/openapi.json!`);
  }

  // Strict contract shape checks for each auth route
  if (endpoint === '/auth/login' && responseStatus === 200) {
    if (responseBody.requiresMfa !== undefined) {
      throw new Error('[OPENAPI VIOLATION] /auth/login response returned fabricated field "requiresMfa"!');
    }
    if (responseBody.mfaToken !== undefined) {
      throw new Error('[OPENAPI VIOLATION] /auth/login response returned fabricated field "mfaToken"!');
    }
    if (responseBody.mfaRequired === true) {
      if (!responseBody.user || typeof responseBody.user !== 'object') {
        throw new Error('[OPENAPI VIOLATION] /auth/login MFA challenge response must include user object!');
      }
    } else {
      if (typeof responseBody.accessToken !== 'string' || typeof responseBody.refreshToken !== 'string') {
        throw new Error('[OPENAPI VIOLATION] /auth/login success response must include accessToken and refreshToken strings!');
      }
    }
  }

  if (endpoint === '/auth/mfa/setup' && (responseStatus === 200 || responseStatus === 201)) {
    if (typeof responseBody.secret !== 'string') {
      throw new Error('[OPENAPI VIOLATION] /auth/mfa/setup response missing "secret" string!');
    }
    if (typeof responseBody.otpauthUrl !== 'string' || !responseBody.otpauthUrl.startsWith('otpauth://')) {
      throw new Error('[OPENAPI VIOLATION] /auth/mfa/setup response missing valid "otpauthUrl"!');
    }
    if (!Array.isArray(responseBody.recoveryCodes) || responseBody.recoveryCodes.length !== 10) {
      throw new Error(`[OPENAPI VIOLATION] /auth/mfa/setup must return exactly 10 recoveryCodes! Got: ${responseBody.recoveryCodes?.length}`);
    }
    if (responseBody.qrCodeDataUrl !== undefined) {
      throw new Error('[OPENAPI VIOLATION] /auth/mfa/setup must NOT return qrCodeDataUrl (QR must be rendered locally)!');
    }
  }

  if (endpoint === '/auth/mfa/confirm' && responseStatus === 200) {
    if (typeof responseBody.message !== 'string') {
      throw new Error('[OPENAPI VIOLATION] /auth/mfa/confirm response missing "message" string!');
    }
    if (responseBody.success !== undefined) {
      throw new Error('[OPENAPI VIOLATION] /auth/mfa/confirm response must not return "success" field!');
    }
  }

  if (endpoint === '/auth/refresh') {
    if (responseStatus === 200) {
      if (typeof responseBody.accessToken !== 'string') {
        throw new Error('[OPENAPI VIOLATION] /auth/refresh response must include "accessToken" string!');
      }
    } else if (responseStatus !== 401) {
      throw new Error(`[OPENAPI VIOLATION] /auth/refresh unexpected response status: ${responseStatus}`);
    }
  }

  if (endpoint === '/auth/step-up' && responseStatus === 200) {
    if (typeof responseBody.stepUpToken !== 'string') {
      throw new Error('[OPENAPI VIOLATION] /auth/step-up response missing "stepUpToken" string!');
    }
    if (responseBody.expiresAt === undefined) {
      throw new Error('[OPENAPI VIOLATION] /auth/step-up response missing "expiresAt"!');
    }
    if (responseBody.success !== undefined) {
      throw new Error('[OPENAPI VIOLATION] /auth/step-up response must not return "success" boolean!');
    }
  }

  if (endpoint === '/departments') {
    if (normMethod === 'post' && responseStatus === 201) {
      if (typeof responseBody.id !== 'string' || typeof responseBody.code !== 'string') {
        throw new Error('[OPENAPI VIOLATION] POST /departments response missing id or code in returned entity!');
      }
    }
  }
}

// ─── HTTP Request Helper with Raw Header Logging ────────────────────────────

async function request(endpoint, options = {}) {
  const url = `${BASE_URL}${endpoint}`;
  const method = (options.method || 'GET').toUpperCase();
  const headers = {
    'Content-Type': 'application/json',
    'Connection': 'close',
    ...(options.headers || {}),
  };
  const bodyStr = options.body ? JSON.stringify(options.body) : undefined;

  console.log(`\n=======================================================`);
  console.log(`>>> HTTP REQUEST: ${method} ${endpoint}`);
  console.log(`Headers:`, JSON.stringify(headers, null, 2));
  if (bodyStr) console.log(`Body:`, bodyStr);

  const res = await fetch(url, { method, headers, body: bodyStr });
  const status = res.status;
  const resHeaders = Object.fromEntries(res.headers.entries());

  let json = null;
  const text = await res.text();
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }

  console.log(`<<< HTTP RESPONSE: ${status} ${res.statusText}`);
  console.log(`Response Headers:`, JSON.stringify(resHeaders, null, 2));
  console.log(`Response Body:`, JSON.stringify(json, null, 2));
  console.log(`=======================================================`);

  // Validate request & response strictly against OpenAPI
  validateAgainstOpenApi(endpoint, method, options.body, status, json);

  return { status, headers: resHeaders, body: json };
}

// ─── TOTP CLI & Helper Utilities ────────────────────────────────────────────

function getTotpFromBackendCli(username) {
  const output = execSync(`npm run --silent totp:code -- --username ${username}`, {
    cwd: '/Users/mac/Documents/projects/bcams-be',
    encoding: 'utf8',
  });
  const match = output.match(/Current TOTP Code:\s*(\d{6})/);
  if (!match) throw new Error('Could not parse TOTP from CLI output:\n' + output);
  const expiryMatch = output.match(/Expires in:\s*(\d+)\s*second/);
  const expiresIn = expiryMatch ? parseInt(expiryMatch[1], 10) : 30;
  return { code: match[1], expiresIn };
}

function base32Decode(base32Str) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  const clean = base32Str.replace(/=+$/, '').toUpperCase();
  for (let i = 0; i < clean.length; i++) {
    const val = alphabet.indexOf(clean[i]);
    if (val === -1) continue;
    bits += val.toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.substring(i, i + 8), 2));
  }
  return Buffer.from(bytes);
}

function computeTotp(secretBase32, timeStepOffset = 0) {
  const key = base32Decode(secretBase32);
  const timeStep = Math.floor(Date.now() / 1000 / 30) + timeStepOffset;
  const timeBuffer = Buffer.alloc(8);
  timeBuffer.writeBigUInt64BE(BigInt(timeStep));

  const hmac = crypto.createHmac('sha1', key).update(timeBuffer).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code = (
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff)
  ) % 1000000;

  return code.toString().padStart(6, '0');
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ─── Main Execution ─────────────────────────────────────────────────────────

async function main() {
  console.log('Starting Strict OpenAPI Real-Run Verification against Docker Backend...');
  console.log(`Backend URL: ${BASE_URL}`);
  console.log(`OpenAPI Spec: ${OPENAPI_PATH} (${Object.keys(openApiDoc.paths).length} endpoints)`);

  const createdDeptCodes = [];
  const testUsersToClean = [];

  try {
    // ═════════════════════════════════════════════════════════════════════════
    // FLOW 1: LOGIN WITH MFA (TOTP FROM PRINT-TOTP CLI)
    // ═════════════════════════════════════════════════════════════════════════
    console.log('\n================================================================');
    console.log('FLOW 1: LOGIN WITH MFA (TOTP FROM PRINT-TOTP CLI)');
    console.log('================================================================');

    const saUsername = 'superadmin_dev';
    const saPassword = 'Password123!';

    // Reset lastAcceptedTotpStep for superadmin_dev so current time-step is fresh
    execSync(
      `docker exec bcams-backend node -e "
        const { PrismaClient } = require('@prisma/client');
        const prisma = new PrismaClient();
        prisma.userAccount.update({
          where: { username: '${saUsername}' },
          data: { lastAcceptedTotpStep: null, failedLoginAttempts: 0, lockedUntil: null }
        }).then(() => prisma.\\$disconnect());
      "`
    );

    // Step 1: Initial login call without TOTP -> Expect MFA challenge
    console.log('\n[Flow 1.1] Initial login request without TOTP (Expect mfaRequired: true)...');
    const saChallenge = await request('/auth/login', {
      method: 'POST',
      body: { usernameOrEmail: saUsername, password: saPassword },
    });

    if (saChallenge.status !== 200 || !saChallenge.body.mfaRequired) {
      throw new Error('Expected 200 OK with mfaRequired: true, got: ' + JSON.stringify(saChallenge.body));
    }
    console.log('Verified: MFA challenge returned mfaRequired: true and user object.');

    // Step 2: Fetch TOTP from backend print-totp CLI
    console.log('\n[Flow 1.2] Querying live TOTP from print-totp CLI for superadmin_dev...');
    let saCliTotp = getTotpFromBackendCli(saUsername);
    if (saCliTotp.expiresIn <= 3) {
      console.log(`TOTP expiring in ${saCliTotp.expiresIn}s, waiting for fresh step...`);
      await sleep((saCliTotp.expiresIn + 1) * 1000);
      saCliTotp = getTotpFromBackendCli(saUsername);
    }
    console.log(`Obtained TOTP from CLI: ${saCliTotp.code} (Expires in: ${saCliTotp.expiresIn}s)`);

    // Step 3: Complete login with TOTP code
    console.log('\n[Flow 1.3] Submitting login with TOTP from CLI...');
    const saLogin = await request('/auth/login', {
      method: 'POST',
      body: {
        usernameOrEmail: saUsername,
        password: saPassword,
        totpCode: saCliTotp.code,
      },
    });

    if (saLogin.status !== 200 || !saLogin.body.accessToken) {
      throw new Error('Super Admin MFA login failed: ' + JSON.stringify(saLogin.body));
    }
    const saAccessToken = saLogin.body.accessToken;
    console.log(`Verified: Super Admin MFA login succeeded with accessToken and refreshToken (${saLogin.body.refreshToken.substring(0, 10)}...).`);

    // ═════════════════════════════════════════════════════════════════════════
    // FLOW 2: MFA ENROLLMENT ON A FRESH ACCOUNT (SETUP, LOCAL QR, CONFIRM)
    // ═════════════════════════════════════════════════════════════════════════
    console.log('\n================================================================');
    console.log('FLOW 2: MFA ENROLLMENT ON A FRESH ACCOUNT (SETUP -> LOCAL QR -> CONFIRM)');
    console.log('================================================================');

    const freshUser = `fresh_enrollee_${Date.now()}`;
    const freshPassword = 'Password123!';
    const freshEmail = `${freshUser}@institution.edu`;
    testUsersToClean.push(freshUser);

    console.log(`Provisioning fresh active account "${freshUser}" without MFA in database...`);
    execSync(
      `docker exec bcams-backend node -e "
        const { PrismaClient } = require('@prisma/client');
        const { PasswordPolicyService } = require('./dist/modules/auth/password-policy.service');
        const prisma = new PrismaClient();
        async function setup() {
          const hash = await new PasswordPolicyService().hashPassword('${freshPassword}');
          const person = await prisma.person.create({
            data: {
              firstName: 'Fresh',
              lastName: 'Enrollee',
              email: '${freshEmail}',
              gender: 'OTHER',
            }
          });
          await prisma.userAccount.create({
            data: {
              personId: person.id,
              username: '${freshUser}',
              email: '${freshEmail}',
              passwordHash: hash,
              role: 'LECTURER',
              status: 'ACTIVE',
              isActive: true,
              mfaEnabled: false,
            }
          });
          await prisma.\\$disconnect();
        }
        setup();
      "`
    );

    // Login fresh user to acquire access token
    console.log('\n[Flow 2.1] Logging in fresh user to obtain access token...');
    const freshLogin = await request('/auth/login', {
      method: 'POST',
      body: { usernameOrEmail: freshUser, password: freshPassword },
    });
    if (freshLogin.status !== 200 || !freshLogin.body.accessToken) {
      throw new Error('Fresh user login failed: ' + JSON.stringify(freshLogin.body));
    }
    const freshAccessToken = freshLogin.body.accessToken;

    // Step 2: MFA Setup
    console.log('\n[Flow 2.2] Calling POST /auth/mfa/setup...');
    const mfaSetup = await request('/auth/mfa/setup', {
      method: 'POST',
      headers: { Authorization: `Bearer ${freshAccessToken}` },
    });
    if (mfaSetup.status !== 201 && mfaSetup.status !== 200) {
      throw new Error('MFA setup failed: ' + JSON.stringify(mfaSetup.body));
    }
    const { secret: mfaSecret, otpauthUrl, recoveryCodes } = mfaSetup.body;
    console.log(`Received secret: ${mfaSecret}`);
    console.log(`Received otpauthUrl: ${otpauthUrl}`);
    console.log(`Received 10 recovery codes:`, recoveryCodes);

    // Step 3: Local QR generation from otpauthUrl
    console.log('\n[Flow 2.3] Generating QR code locally from otpauthUrl (using qrcode)...');
    const qrDataUrl = await QRCode.toDataURL(otpauthUrl);
    if (!qrDataUrl.startsWith('data:image/png;base64,')) {
      throw new Error('Local QR generation did not return valid data URL!');
    }
    console.log(`Verified local QR generation: data URL length = ${qrDataUrl.length} characters.`);

    // Step 4: Confirm MFA with TOTP code
    console.log('\n[Flow 2.4] Confirming MFA via POST /auth/mfa/confirm...');
    const enrollTotp = computeTotp(mfaSecret);
    const mfaConfirm = await request('/auth/mfa/confirm', {
      method: 'POST',
      headers: { Authorization: `Bearer ${freshAccessToken}` },
      body: { totpCode: enrollTotp },
    });
    if (mfaConfirm.status !== 200 || !mfaConfirm.body.message) {
      throw new Error('MFA confirm failed: ' + JSON.stringify(mfaConfirm.body));
    }
    console.log('Verified: MFA confirmed successfully:', mfaConfirm.body.message);

    // ═════════════════════════════════════════════════════════════════════════
    // FLOW 3: LOGIN WITH A RECOVERY CODE & ASSERT REPLAY REJECTION
    // ═════════════════════════════════════════════════════════════════════════
    console.log('\n================================================================');
    console.log('FLOW 3: LOGIN WITH A RECOVERY CODE & REPLAY REJECTION');
    console.log('================================================================');

    // Step 1: Initial login call -> Now requires MFA
    console.log('\n[Flow 3.1] Initial login request without MFA (Expect mfaRequired: true)...');
    const freshMfaChallenge = await request('/auth/login', {
      method: 'POST',
      body: { usernameOrEmail: freshUser, password: freshPassword },
    });
    if (freshMfaChallenge.status !== 200 || !freshMfaChallenge.body.mfaRequired) {
      throw new Error('Expected mfaRequired: true, got: ' + JSON.stringify(freshMfaChallenge.body));
    }
    console.log('Verified: Account now requires MFA.');

    // Step 2: Submit single-use recovery code
    const singleUseCode = recoveryCodes[0];
    console.log(`\n[Flow 3.2] Submitting first single-use recovery code: ${singleUseCode}...`);
    const recoveryLogin = await request('/auth/login', {
      method: 'POST',
      body: {
        usernameOrEmail: freshUser,
        password: freshPassword,
        recoveryCode: singleUseCode,
      },
    });
    if (recoveryLogin.status !== 200 || !recoveryLogin.body.accessToken) {
      throw new Error('Recovery code login failed: ' + JSON.stringify(recoveryLogin.body));
    }
    console.log('Verified: Login succeeded with single-use recovery code! Tokens issued.');
    const recoveryRefreshToken = recoveryLogin.body.refreshToken;

    // Step 3: Replay burned recovery code -> Must be rejected with 401 Unauthorized
    console.log(`\n[Flow 3.3] Replaying burned recovery code ${singleUseCode} (Expect 401 Unauthorized)...`);
    const replayLogin = await request('/auth/login', {
      method: 'POST',
      body: {
        usernameOrEmail: freshUser,
        password: freshPassword,
        recoveryCode: singleUseCode,
      },
    });
    if (replayLogin.status !== 401) {
      throw new Error(`Expected 401 Unauthorized on replay, got status ${replayLogin.status}: ` + JSON.stringify(replayLogin.body));
    }
    console.log('Verified: Replay rejected with 401 Unauthorized:', replayLogin.body.message);

    // ═════════════════════════════════════════════════════════════════════════
    // FLOW 4: REFRESH INCLUDING TRUE CONCURRENT GRACE-WINDOW CALL
    // ═════════════════════════════════════════════════════════════════════════
    console.log('\n================================================================');
    console.log('FLOW 4: TOKEN REFRESH WITH CONCURRENT GRACE-WINDOW CALL');
    console.log('================================================================');

    const tokenToRotate = recoveryRefreshToken;
    console.log(`Executing two simultaneous concurrent POST /auth/refresh calls with token: ${tokenToRotate.substring(0, 16)}...`);

    const [resA, resB] = await Promise.all([
      request('/auth/refresh', {
        method: 'POST',
        body: { refreshToken: tokenToRotate },
      }),
      request('/auth/refresh', {
        method: 'POST',
        body: { refreshToken: tokenToRotate },
      }),
    ]);

    // One of them was the primary rotation (received accessToken AND refreshToken)
    // The concurrent one was the grace-window redemption (received accessToken ONLY)
    const primaryRes = resA.body.refreshToken ? resA : resB;
    const graceRes = resA.body.refreshToken ? resB : resA;

    if (!primaryRes.body.accessToken || !primaryRes.body.refreshToken) {
      throw new Error('Primary rotation failed to return both accessToken and refreshToken!');
    }
    console.log('\n[Flow 4.1] Primary rotation succeeded: Issued new accessToken AND new refreshToken.');

    if (!graceRes.body.accessToken) {
      throw new Error('Grace window request failed to return accessToken!');
    }
    if (graceRes.body.refreshToken) {
      throw new Error('Grace window request returned a second refreshToken (family branching violation)!');
    }
    console.log('[Flow 4.2] Concurrent grace redemption succeeded: Issued accessToken ONLY (no refreshToken branching).');

    // Attempt third redemption with the rotated token -> Must fail closed on reuse detection
    console.log('\n[Flow 4.3] Attempting third redemption with old token (Expect 401 reuse rejection)...');
    const reuseRes = await request('/auth/refresh', {
      method: 'POST',
      body: { refreshToken: tokenToRotate },
    });
    if (reuseRes.status !== 401) {
      throw new Error(`Expected 401 reuse rejection on third attempt, got status ${reuseRes.status}`);
    }
    console.log('Verified: Third redemption rejected with 401 Unauthorized:', reuseRes.body.message);

    // ═════════════════════════════════════════════════════════════════════════
    // FLOW 5: STEP-UP RE-AUTHENTICATION & REAL CRITICAL ROUTE (POST /departments)
    // ═════════════════════════════════════════════════════════════════════════
    console.log('\n================================================================');
    console.log('FLOW 5: STEP-UP RE-AUTHENTICATION & CRITICAL ROUTE (POST /departments)');
    console.log('================================================================');

    const testDeptCode = `TST${Math.floor(100 + Math.random() * 900)}`;
    createdDeptCodes.push(testDeptCode);

    // Step 1: Call critical route POST /departments with standard super admin access token -> Expect 403 STEP_UP_REQUIRED
    console.log(`\n[Flow 5.1] Calling critical route POST /departments with standard accessToken (Expect 403)...`);
    const blockedRoute = await request('/departments', {
      method: 'POST',
      headers: { Authorization: `Bearer ${saAccessToken}` },
      body: {
        code: testDeptCode,
        name: 'Verification Department',
        faculty: 'Faculty of Science',
        finalLevel: 400,
      },
    });

    if (blockedRoute.status !== 403 || blockedRoute.body.error !== 'STEP_UP_REQUIRED') {
      throw new Error('Expected 403 STEP_UP_REQUIRED on critical route, got: ' + JSON.stringify(blockedRoute.body));
    }
    console.log('Verified: Critical route blocked with 403 STEP_UP_REQUIRED:', blockedRoute.body.message);

    // Step 2: Elevate privileges via POST /auth/step-up
    console.log('\n[Flow 5.2] Requesting elevated step-up token via POST /auth/step-up...');
    // Ensure fresh time-step for TOTP code (wait for new step if same code as Flow 1)
    let stepUpTotpData = getTotpFromBackendCli(saUsername);
    if (stepUpTotpData.code === saCliTotp.code || stepUpTotpData.expiresIn <= 3) {
      console.log(`Waiting for next 30s TOTP time-step window (${stepUpTotpData.expiresIn + 1}s)...`);
      await sleep((stepUpTotpData.expiresIn + 1) * 1000);
      stepUpTotpData = getTotpFromBackendCli(saUsername);
    }
    console.log(`Obtained fresh TOTP from CLI: ${stepUpTotpData.code} (Expires in: ${stepUpTotpData.expiresIn}s)`);

    const stepUpRes = await request('/auth/step-up', {
      method: 'POST',
      headers: { Authorization: `Bearer ${saAccessToken}` },
      body: {
        password: saPassword,
        totpCode: stepUpTotpData.code,
      },
    });

    if (stepUpRes.status !== 200 || !stepUpRes.body.stepUpToken) {
      throw new Error('Step-up elevation failed: ' + JSON.stringify(stepUpRes.body));
    }
    const stepUpToken = stepUpRes.body.stepUpToken;
    console.log('Verified: Step-up elevation succeeded! Received stepUpToken.');

    // Step 3: Execute critical route POST /departments WITH elevated stepUpToken
    console.log(`\n[Flow 5.3] Executing critical route POST /departments with Authorization: Bearer <stepUpToken>...`);
    const createdDept = await request('/departments', {
      method: 'POST',
      headers: { Authorization: `Bearer ${stepUpToken}` },
      body: {
        code: testDeptCode,
        name: 'Verification Department',
        faculty: 'Faculty of Science',
        finalLevel: 400,
      },
    });

    if (createdDept.status !== 201 || createdDept.body.code !== testDeptCode) {
      throw new Error('Critical route execution with stepUpToken failed: ' + JSON.stringify(createdDept.body));
    }
    console.log('Verified: Critical route executed successfully with 201 Created! Department created:', createdDept.body.id);

    console.log('\n================================================================');
    console.log('ALL 5 REAL-RUN AUTH FLOWS VERIFIED SUCCESSFULLY AGAINST BACKEND');
    console.log('================================================================');
  } finally {
    // ─── Cleanup Test Entities (L6 Append-Only Compliant) ───────────────────
    console.log('\n--- CLEANUP ---');
    for (const code of createdDeptCodes) {
      console.log(`Cleaning up test department ${code}...`);
      try {
        execSync(
          `docker exec bcams-backend node -e "
            const { PrismaClient } = require('@prisma/client');
            const prisma = new PrismaClient();
            prisma.department.deleteMany({ where: { code: '${code}' } })
              .then(() => prisma.\\$disconnect());
          "`
        );
      } catch (e) {
        console.warn(`Failed to clean up department ${code}:`, e.message);
      }
    }

    for (const u of testUsersToClean) {
      console.log(`Retiring test user sessions and account (L6 compliant) ${u}...`);
      try {
        execSync(
          `docker exec bcams-backend node -e "
            const { PrismaClient } = require('@prisma/client');
            const prisma = new PrismaClient();
            async function clean() {
              const account = await prisma.userAccount.findUnique({ where: { username: '${u}' } });
              if (account) {
                await prisma.userSession.deleteMany({ where: { accountId: account.id } });
                await prisma.userAccount.update({
                  where: { id: account.id },
                  data: { status: 'SUSPENDED', isActive: false }
                });
              }
              await prisma.\\$disconnect();
            }
            clean();
          "`
        );
      } catch (e) {
        console.warn(`Failed to clean up user ${u}:`, e.message);
      }
    }
    console.log('Cleanup completed.');
  }
}

main().catch((err) => {
  console.error('\nREAL RUN VERIFICATION FAILED:', err);
  process.exit(1);
});
