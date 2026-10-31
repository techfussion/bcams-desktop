/**
 * BCAMS Desktop — Account Activation Page (C2.4 / L8 / O6)
 *
 * Implements user account activation across three supported paths:
 * 1. Deep-link activation (bcams://activate?token=...)
 * 2. Manual invitation token entry
 * 3. 12-character activation code fallback with identifier confirmation (for users without email)
 */

import React, { useState, useEffect } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { api } from '@/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  ShieldCheck, CheckCircle2, ShieldAlert,
  Loader2, ArrowRight, KeyRound, ArrowLeft,
} from 'lucide-react';

export function ActivatePage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [activeTab, setActiveTab] = useState<'invitation' | 'code'>('invitation');

  // Invitation Token Flow State
  const [token, setToken] = useState(searchParams.get('token') || '');
  const [tokenPassword, setTokenPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // Activation Code Flow State
  const [identifier, setIdentifier] = useState(''); // matricNumber or staffNumber
  const [activationCode, setActivationCode] = useState('');
  const [codePassword, setCodePassword] = useState('');
  const [confirmCodePassword, setConfirmCodePassword] = useState('');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Auto-detect token from deep-link protocol if opened via desktop scheme
  useEffect(() => {
    async function checkDeepLinkToken() {
      if (typeof window !== 'undefined' && (window as any).bcamsDesktop?.auth?.getDeepLinkPayload) {
        const payload = await (window as any).bcamsDesktop.auth.getDeepLinkPayload();
        if (payload?.action === 'activate' && payload.token) {
          setToken(payload.token);
          setActiveTab('invitation');
        }
      }
    }
    checkDeepLinkToken();
  }, []);

  const handleActivateInvitation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token.trim()) {
      setError('Please provide your invitation token.');
      return;
    }
    if (tokenPassword.length < 10) {
      setError('Password must be at least 10 characters in length.');
      return;
    }
    if (tokenPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      await (api as any).activateInvitation(token.trim(), tokenPassword);
      setSuccessMessage('Account successfully activated! You may now sign in.');
      setTimeout(() => navigate('/login'), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Activation failed. The token may be expired or invalid.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleActivateCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!identifier.trim()) {
      setError('Please enter your Matric Number or Staff ID.');
      return;
    }
    if (!activationCode.trim()) {
      setError('Please enter your 12-character activation code.');
      return;
    }
    if (codePassword.length < 10) {
      setError('Password must be at least 10 characters in length.');
      return;
    }
    if (codePassword !== confirmCodePassword) {
      setError('Passwords do not match.');
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      await (api as any).activateWithCode(identifier.trim(), activationCode.trim(), codePassword);
      setSuccessMessage('Account successfully activated! You may now sign in.');
      setTimeout(() => navigate('/login'), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Activation failed. Please check your identifier and code.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAFBFC] flex items-center justify-center p-4 sm:p-6 select-none">
      <div className="w-full max-w-lg space-y-6">
        <div className="flex items-center gap-2">
          <Link
            to="/login"
            className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1 font-medium"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Sign In
          </Link>
        </div>

        <Card className="border shadow-lg rounded-2xl overflow-hidden">
          <CardHeader className="bg-gradient-to-r from-slate-900 via-slate-800 to-indigo-950 text-white p-6">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center text-white">
                <ShieldCheck className="w-6 h-6" />
              </div>
              <div>
                <CardTitle className="text-lg font-bold text-white">Activate BCAMS Account</CardTitle>
                <CardDescription className="text-xs text-slate-300">
                  Set up your password and unlock institutional services
                </CardDescription>
              </div>
            </div>
          </CardHeader>

          <CardContent className="p-6">
            {successMessage ? (
              <div className="py-8 text-center space-y-4">
                <div className="w-14 h-14 rounded-2xl bg-emerald-500/10 text-emerald-600 flex items-center justify-center mx-auto">
                  <CheckCircle2 className="w-8 h-8" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-base font-bold text-foreground">Activation Complete</h3>
                  <p className="text-xs text-muted-foreground">{successMessage}</p>
                </div>
                <Button onClick={() => navigate('/login')} className="mt-4">
                  Proceed to Sign In
                  <ArrowRight className="w-4 h-4 ml-2" />
                </Button>
              </div>
            ) : (
              <Tabs value={activeTab} onValueChange={(val) => { setActiveTab(val as any); setError(null); }}>
                <TabsList className="grid grid-cols-2 mb-6">
                  <TabsTrigger value="invitation" className="text-xs">
                    Email Invitation Token
                  </TabsTrigger>
                  <TabsTrigger value="code" className="text-xs">
                    Activation Code (No Email)
                  </TabsTrigger>
                </TabsList>

                {/* TAB 1: INVITATION TOKEN */}
                <TabsContent value="invitation" className="space-y-4">
                  <form onSubmit={handleActivateInvitation} className="space-y-4">
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-foreground">Invitation Token</label>
                      <Input
                        type="text"
                        placeholder="Paste 64-character token from invitation"
                        value={token}
                        onChange={(e) => setToken(e.target.value)}
                        disabled={isSubmitting}
                        className="h-10 text-xs font-mono"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-foreground">New Password (Min 10 characters)</label>
                      <Input
                        type="password"
                        placeholder="••••••••••••"
                        value={tokenPassword}
                        onChange={(e) => setTokenPassword(e.target.value)}
                        disabled={isSubmitting}
                        className="h-10 text-sm"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-foreground">Confirm Password</label>
                      <Input
                        type="password"
                        placeholder="••••••••••••"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        disabled={isSubmitting}
                        className="h-10 text-sm"
                      />
                    </div>

                    {error && (
                      <div className="flex items-center gap-2 text-xs text-destructive bg-destructive/10 p-3 rounded-lg">
                        <ShieldAlert className="w-4 h-4 shrink-0" />
                        <span>{error}</span>
                      </div>
                    )}

                    <Button type="submit" disabled={isSubmitting} className="w-full h-10 font-medium">
                      {isSubmitting ? (
                        <>
                          <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                          Activating...
                        </>
                      ) : (
                        'Activate Account'
                      )}
                    </Button>
                  </form>
                </TabsContent>

                {/* TAB 2: ACTIVATION CODE WITH IDENTIFIER */}
                <TabsContent value="code" className="space-y-4">
                  <form onSubmit={handleActivateCode} className="space-y-4">
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-foreground">
                        Identifier (Matric Number or Staff ID)
                      </label>
                      <Input
                        type="text"
                        placeholder="e.g. CSC/2021/001 or STF-102"
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                        disabled={isSubmitting}
                        className="h-10 text-sm"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-foreground">
                        12-Character Activation Code
                      </label>
                      <Input
                        type="text"
                        placeholder="XXXX-XXXX-XXXX"
                        value={activationCode}
                        onChange={(e) => setActivationCode(e.target.value.toUpperCase())}
                        disabled={isSubmitting}
                        className="h-10 text-sm font-mono tracking-wider text-center font-bold"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-foreground">New Password (Min 10 characters)</label>
                      <Input
                        type="password"
                        placeholder="••••••••••••"
                        value={codePassword}
                        onChange={(e) => setCodePassword(e.target.value)}
                        disabled={isSubmitting}
                        className="h-10 text-sm"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-foreground">Confirm Password</label>
                      <Input
                        type="password"
                        placeholder="••••••••••••"
                        value={confirmCodePassword}
                        onChange={(e) => setConfirmCodePassword(e.target.value)}
                        disabled={isSubmitting}
                        className="h-10 text-sm"
                      />
                    </div>

                    {error && (
                      <div className="flex items-center gap-2 text-xs text-destructive bg-destructive/10 p-3 rounded-lg">
                        <ShieldAlert className="w-4 h-4 shrink-0" />
                        <span>{error}</span>
                      </div>
                    )}

                    <Button type="submit" disabled={isSubmitting} className="w-full h-10 font-medium">
                      {isSubmitting ? (
                        <>
                          <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                          Activating...
                        </>
                      ) : (
                        'Activate Account'
                      )}
                    </Button>
                  </form>
                </TabsContent>
              </Tabs>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

