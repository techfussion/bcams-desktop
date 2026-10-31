/**
 * Fixture: Deliberate Security Lint Violations
 * 
 * Used by security-lint-enforcement.test.ts to prove that ESLint security
 * rules strictly fire on insecure practices in renderer code.
 */
import React from 'react';
// Violation 1: Forbidden mock import
// @ts-ignore
import { mockUsers } from '../../__tests__/mocks/mock-adapter';

export function InsecureComponent() {
  // Violation 2: eval()
  const payload = 'alert(1)';
  eval(payload);

  // Violation 3: localStorage access
  localStorage.setItem('auth_token', 'leak');

  // Violation 4: sessionStorage access
  sessionStorage.setItem('session_key', 'leak');

  // Violation 5: dangerouslySetInnerHTML
  return (
    <div dangerouslySetInnerHTML={{ __html: '<script>alert(1)</script>' }}>
      {mockUsers ? 'Mock present' : 'No mock'}
    </div>
  );
}
