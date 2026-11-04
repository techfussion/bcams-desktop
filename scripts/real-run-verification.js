/**
 * Real Run Against Docker Backend (Chunk I1a / Requirement 6)
 *
 * Verifies live auth contracts against running NestJS container (http://localhost:3000):
 * 1. MFA enrollment -> render QR locally -> confirm -> save 10 recovery codes
 * 2. Login with MFA required -> recovery code submit -> success
 * 3. Login with MFA required -> TOTP submit -> success
 * 4. Token refresh via grace window (two refreshes with same token within grace period)
 * 5. Step-up trigger -> 403 STEP_UP_REQUIRED -> elevate via /auth/step-up -> execute critical action 200 OK
 */

const QRCode = require('qrcode');
const crypto = require('crypto');
const { execSync } = require('child_process');

const BASE_URL = 'http://localhost:3000';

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

function generateTotp(secretBase32, timeStepOffset = 0) {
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

async function request(endpoint, options = {}) {
  const url = `${BASE_URL}${endpoint}`;
  const method = options.method || 'GET';
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };
  const body = options.body ? JSON.stringify(options.body) : undefined;

  console.log(`\n=======================================================`);
  console.log(`>>> HTTP REQUEST: ${method} ${endpoint}`);
  console.log(`Headers:`, headers);
  if (body) console.log(`Body:`, body);

  const res = await fetch(url, { method, headers, body });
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
  console.log(`Response Headers:`, resHeaders);
  console.log(`Response Body:`, JSON.stringify(json, null, 2));
  console.log(`=======================================================`);

  return { status, headers: resHeaders, body: json };
}

async function main() {
  console.log('Starting Real Run Verification against Docker container (http://localhost:3000)...');

  const testUser = `test_hod_${Date.now()}`;
  const testPassword = 'Password123!';
  const testEmail = `${testUser}@institution.edu`;

  // ─── 0. Provision active test HOD in backend database
  console.log(`Provisioning test user "${testUser}" (Role: HOD)...`);
  execSync(
    `docker exec bcams-backend node -e "
      const { PrismaClient } = require('@prisma/client');
      const { PasswordPolicyService } = require('./dist/modules/auth/password-policy.service');
      const prisma = new PrismaClient();
      async function setup() {
        const hash = await new PasswordPolicyService().hashPassword('${testPassword}');
        const person = await prisma.person.create({
          data: {
            firstName: 'RealRun',
            lastName: 'HOD',
            email: '${testEmail}',
            gender: 'OTHER',
          }
        });
        await prisma.userAccount.create({
          data: {
            personId: person.id,
            username: '${testUser}',
            email: '${testEmail}',
            passwordHash: hash,
            role: 'HOD',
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

  // ─── 1. Login initial (MFA not yet enabled)
  console.log('\n--- FLOW 1: INITIAL LOGIN WITHOUT MFA ---');
  const login1 = await request('/auth/login', {
    method: 'POST',
    body: { usernameOrEmail: testUser, password: testPassword },
  });
  if (login1.status !== 200 || !login1.body.accessToken) {
    throw new Error('Initial login failed: ' + JSON.stringify(login1.body));
  }
  let currentAccessToken = login1.body.accessToken;
  let currentRefreshToken = login1.body.refreshToken;
  console.log('Initial login successful. Access & Refresh tokens acquired.');

  // ─── 2. MFA Enrollment: Setup -> Local QR -> Confirm
  console.log('\n--- FLOW 2: MFA ENROLLMENT (SETUP -> LOCAL QR -> CONFIRM) ---');
  const setupRes = await request('/auth/mfa/setup', {
    method: 'POST',
    headers: { Authorization: `Bearer ${currentAccessToken}` },
  });
  if (setupRes.status !== 201 && setupRes.status !== 200) {
    throw new Error('MFA setup failed: ' + JSON.stringify(setupRes.body));
  }
  const { secret, otpauthUrl, recoveryCodes } = setupRes.body;
  console.log(`Received MFA Secret: ${secret}`);
  console.log(`Received OTPAuth URL: ${otpauthUrl}`);
  console.log(`Received 10 Recovery Codes:`, recoveryCodes);

  if (!recoveryCodes || recoveryCodes.length !== 10) {
    throw new Error(`Expected exactly 10 recovery codes, got: ${recoveryCodes?.length}`);
  }

  // Render QR code locally from otpauthUrl
  const qrDataUrl = await QRCode.toDataURL(otpauthUrl);
  console.log(`Successfully generated QR Data URL locally (${qrDataUrl.substring(0, 50)}... length: ${qrDataUrl.length})`);

  // Confirm MFA with current TOTP code
  const confirmTotp = generateTotp(secret);
  console.log(`Generated TOTP for confirmation: ${confirmTotp}`);

  const confirmRes = await request('/auth/mfa/confirm', {
    method: 'POST',
    headers: { Authorization: `Bearer ${currentAccessToken}` },
    body: { totpCode: confirmTotp },
  });
  if (confirmRes.status !== 200 || !confirmRes.body.message) {
    throw new Error('MFA confirm failed: ' + JSON.stringify(confirmRes.body));
  }
  console.log('MFA Confirmation Result: 200 OK -', confirmRes.body.message);

  // ─── 3. Login with MFA Required -> Submit Recovery Code -> Success
  console.log('\n--- FLOW 3: LOGIN WITH MFA REQUIRED -> SUBMIT RECOVERY CODE ---');
  // First attempt: username and password only -> expect challenge
  const mfaChallenge1 = await request('/auth/login', {
    method: 'POST',
    body: { usernameOrEmail: testUser, password: testPassword },
  });
  if (!mfaChallenge1.body.mfaRequired) {
    throw new Error('Expected mfaRequired: true on login challenge');
  }
  console.log('Login Challenge received: mfaRequired = true');

  // Second attempt: submit first single-use recovery code
  const singleUseRecoveryCode = recoveryCodes[0];
  console.log(`Submitting single-use recovery code: ${singleUseRecoveryCode}`);
  const recoveryLogin = await request('/auth/login', {
    method: 'POST',
    body: {
      usernameOrEmail: testUser,
      password: testPassword,
      recoveryCode: singleUseRecoveryCode,
    },
  });
  if (recoveryLogin.status !== 200 || !recoveryLogin.body.accessToken) {
    throw new Error('Recovery code login failed: ' + JSON.stringify(recoveryLogin.body));
  }
  console.log('Recovery Code Login Succeeded! Access Token received.');

  // Verify that the used recovery code is consumed (fails if re-used)
  console.log('Verifying single-use recovery code consumption on reuse...');
  const reuseRecovery = await request('/auth/login', {
    method: 'POST',
    body: {
      usernameOrEmail: testUser,
      password: testPassword,
      recoveryCode: singleUseRecoveryCode,
    },
  });
  if (reuseRecovery.status !== 401) {
    throw new Error('Reused recovery code should have been rejected with 401 Unauthorized');
  }
  console.log('Verified: consumed recovery code was rejected with 401 Unauthorized.');

  // ─── 4. Login with MFA Required -> Submit TOTP -> Success
  console.log('\n--- FLOW 4: LOGIN WITH MFA REQUIRED -> SUBMIT TOTP CODE ---');
  // Wait to avoid time-step replay rejection from confirm step
  await new Promise((r) => setTimeout(r, 1000));
  const currentTotp = generateTotp(secret, 1); // step offset 1 to guarantee fresh step
  console.log(`Submitting fresh TOTP code for login: ${currentTotp}`);

  const totpLogin = await request('/auth/login', {
    method: 'POST',
    body: {
      usernameOrEmail: testUser,
      password: testPassword,
      totpCode: currentTotp,
    },
  });

  if (totpLogin.status !== 200 || !totpLogin.body.accessToken) {
    throw new Error('TOTP login failed: ' + JSON.stringify(totpLogin.body));
  }
  console.log('TOTP Login Succeeded! Fresh tokens obtained.');
  currentAccessToken = totpLogin.body.accessToken;
  currentRefreshToken = totpLogin.body.refreshToken;

  // ─── 5. Token Refresh via Grace Window
  console.log('\n--- FLOW 5: TOKEN REFRESH VIA GRACE WINDOW (CONCURRENT / MULTI-WINDOW) ---');
  const tokenToRotate = currentRefreshToken;

  // Request 1: Full token rotation
  console.log('Call 1: Full token family rotation...');
  const refresh1 = await request('/auth/refresh', {
    method: 'POST',
    body: { refreshToken: tokenToRotate },
  });
  if (refresh1.status !== 200 || !refresh1.body.accessToken || !refresh1.body.refreshToken) {
    throw new Error('Rotation 1 failed: ' + JSON.stringify(refresh1.body));
  }
  console.log('Call 1 Succeeded: Received new accessToken AND new refreshToken.');

  // Request 2: In-flight concurrent request with the SAME old refreshToken (within 15s grace window)
  console.log('Call 2: In-flight grace window redemption with previous refresh token...');
  const refresh2 = await request('/auth/refresh', {
    method: 'POST',
    body: { refreshToken: tokenToRotate },
  });
  if (refresh2.status !== 200 || !refresh2.body.accessToken) {
    throw new Error('Grace redemption failed: ' + JSON.stringify(refresh2.body));
  }
  if (refresh2.body.refreshToken) {
    throw new Error('Grace window response MUST return accessToken ONLY (no new refreshToken)');
  }
  console.log('Call 2 Grace Redemption Succeeded! Received accessToken only, zero refreshToken branching.');

  // Request 3: Third redemption of the same token -> MUST trigger reuse rejection & family revocation
  console.log('Call 3: Attempting third redemption -> Must fail closed on reuse detection...');
  const refresh3 = await request('/auth/refresh', {
    method: 'POST',
    body: { refreshToken: tokenToRotate },
  });
  if (refresh3.status !== 401) {
    throw new Error('Expected 401 reuse rejection on third redemption');
  }
  console.log('Call 3 Verified: fail-closed 401 reuse detection triggered:', refresh3.body.message);

  // ─── 6. Step-Up Re-Authentication & Critical Action Execution
  console.log('\n--- FLOW 6: STEP-UP RE-AUTHENTICATION & CRITICAL ACTION ---');
  // Use seeded Super Admin (superadmin_dev)
  const saUser = 'superadmin_dev';
  const saPass = 'Password123!';
  const saSecret = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';

  console.log(`Authenticating as Super Admin "${saUser}"...`);
  // Reset lastAcceptedTotpStep so current time-step TOTP is accepted for login
  execSync(
    `docker exec bcams-backend node -e "
      const { PrismaClient } = require('@prisma/client');
      const prisma = new PrismaClient();
      prisma.userAccount.update({
        where: { username: 'superadmin_dev' },
        data: { lastAcceptedTotpStep: null }
      }).then(() => prisma.\\$disconnect());
    "`
  );

  const saTotp = generateTotp(saSecret);
  const saLogin = await request('/auth/login', {
    method: 'POST',
    body: { usernameOrEmail: saUser, password: saPass, totpCode: saTotp },
  });
  if (saLogin.status !== 200 || !saLogin.body.accessToken) {
    throw new Error('Super Admin login failed: ' + JSON.stringify(saLogin.body));
  }
  const saAccessToken = saLogin.body.accessToken;

  // Attempt critical action (/audit-logs/export) WITHOUT step-up token
  console.log('Attempting critical endpoint GET /audit-logs/export without step-up...');
  const blockedAction = await request('/audit-logs/export', {
    method: 'GET',
    headers: { Authorization: `Bearer ${saAccessToken}` },
  });
  if (blockedAction.status !== 403 || blockedAction.body.error !== 'STEP_UP_REQUIRED') {
    throw new Error('Expected 403 STEP_UP_REQUIRED, got: ' + JSON.stringify(blockedAction.body));
  }
  console.log('Verified: Critical endpoint returned 403 STEP_UP_REQUIRED.');

  // Reset lastAcceptedTotpStep before step-up re-authentication
  execSync(
    `docker exec bcams-backend node -e "
      const { PrismaClient } = require('@prisma/client');
      const prisma = new PrismaClient();
      prisma.userAccount.update({
        where: { username: 'superadmin_dev' },
        data: { lastAcceptedTotpStep: null }
      }).then(() => prisma.\\$disconnect());
    "`
  );

  const stepUpTotp = generateTotp(saSecret);
  console.log(`Elevating claims via POST /auth/step-up with TOTP: ${stepUpTotp}...`);
  const stepUpRes = await request('/auth/step-up', {
    method: 'POST',
    headers: { Authorization: `Bearer ${saAccessToken}` },
    body: { password: saPass, totpCode: stepUpTotp },
  });
  if (stepUpRes.status !== 200 || !stepUpRes.body.stepUpToken) {
    throw new Error('Step-up elevation failed: ' + JSON.stringify(stepUpRes.body));
  }
  const { stepUpToken, expiresAt } = stepUpRes.body;
  console.log(`Step-up Succeeded! stepUpToken received (expiresAt: ${expiresAt})`);

  // Repeat critical action WITH stepUpToken in Authorization header
  console.log('Executing critical endpoint GET /audit-logs/export with elevated stepUpToken...');
  const allowedAction = await request('/audit-logs/export', {
    method: 'GET',
    headers: { Authorization: `Bearer ${stepUpToken}` },
  });
  if (allowedAction.status !== 200) {
    throw new Error('Critical action with stepUpToken failed: ' + JSON.stringify(allowedAction.body));
  }
  console.log('Critical action succeeded with 200 OK! Export metadata returned:', allowedAction.body);

  // ─── 7. Cleanup test HOD user (Suspend account & revoke sessions without violating L6 append-only audit trigger)
  console.log('\nCleaning up test user sessions and retiring account (L6 compliant)...');
  execSync(
    `docker exec bcams-backend node -e "
      const { PrismaClient } = require('@prisma/client');
      const prisma = new PrismaClient();
      async function clean() {
        const u = await prisma.userAccount.findUnique({ where: { username: '${testUser}' } });
        if (u) {
          await prisma.userSession.deleteMany({ where: { accountId: u.id } });
          await prisma.userAccount.update({
            where: { id: u.id },
            data: { status: 'SUSPENDED', isActive: false }
          });
        }
        await prisma.\\$disconnect();
      }
      clean();
    "`
  );

  console.log('\n=======================================================');
  console.log('ALL REAL-RUN AUTH FLOWS COMPLETED SUCCESSFULLY!');
  console.log('=======================================================');
}

main().catch((err) => {
  console.error('\nREAL RUN VERIFICATION FAILED:', err);
  process.exit(1);
});
