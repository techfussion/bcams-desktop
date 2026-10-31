/**
 * BCAMS Desktop — Forgot Password Page (C2.4 / L8)
 *
 * Requests password reset token via institutional email.
 */

import React, { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { api } from '@/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { KeyRound, CheckCircle2, ShieldAlert, Loader2, ArrowLeft, ArrowRight } from 'lucide-react';

export function ForgotPasswordPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) {
      setError('Please enter your institutional email address.');
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      await (api as any).requestPasswordReset(email.trim());
      setSubmitted(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to request password reset.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAFBFC] flex items-center justify-center p-4 sm:p-6 select-none">
      <div className="w-full max-w-md space-y-6">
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
                <KeyRound className="w-6 h-6" />
              </div>
              <div>
                <CardTitle className="text-lg font-bold text-white">Reset Password</CardTitle>
                <CardDescription className="text-xs text-slate-300">
                  Request a password reset link for your account
                </CardDescription>
              </div>
            </div>
          </CardHeader>

          <CardContent className="p-6">
            {submitted ? (
              <div className="py-6 text-center space-y-4">
                <div className="w-14 h-14 rounded-2xl bg-emerald-500/10 text-emerald-600 flex items-center justify-center mx-auto">
                  <CheckCircle2 className="w-8 h-8" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-base font-bold text-foreground">Check Your Email</h3>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    If an active account exists for <span className="font-semibold text-foreground">{email}</span>, a secure password reset link has been dispatched.
                  </p>
                </div>
                <div className="pt-2 flex flex-col gap-2">
                  <Button onClick={() => navigate('/reset-password')} variant="outline">
                    I Have a Reset Token
                    <ArrowRight className="w-4 h-4 ml-2" />
                  </Button>
                  <Button onClick={() => navigate('/login')} variant="ghost">
                    Return to Sign In
                  </Button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-foreground">Institutional Email Address</label>
                  <Input
                    type="email"
                    placeholder="user@institution.edu"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    disabled={isSubmitting}
                    autoFocus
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
                      Dispatching Reset Request...
                    </>
                  ) : (
                    'Send Reset Link'
                  )}
                </Button>
              </form>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

