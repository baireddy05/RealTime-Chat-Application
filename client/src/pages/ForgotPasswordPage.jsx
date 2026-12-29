import PulseBackdrop from "../components/PulseBackdrop";
import EmojiSpan from "../components/EmojiSpan";
import { useState, useRef, useEffect } from "react";
import { useAuthStore } from "../store/useAuthStore";
import { useThemeStore } from "../store/useThemeStore";
import PulseLogo from "../components/PulseLogo";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  Loader,
  Lock,
  Eye,
  EyeOff,
  AlertCircle,
  Mail,
  Sun,
  Moon,
  ArrowLeft,
  KeyRound,
  ShieldCheck,
  CheckCircle2,
  RefreshCw,
  Sparkles,
  Copy,
} from "lucide-react";

const ForgotPasswordPage = () => {
  const [searchParams] = useSearchParams();
  const emailParam = searchParams.get("email");
  const otpParam = searchParams.get("otp");

  const [step, setStep] = useState(() => (otpParam && /^\d{6}$/.test(otpParam) ? 2 : 1));
  const [identifier, setIdentifier] = useState(() => emailParam || "");
  const [resolvedEmail, setResolvedEmail] = useState(() => emailParam || "");
  const [maskedEmail, setMaskedEmail] = useState(() => {
    if (!emailParam) return "";
    const [localPart, domain] = emailParam.split("@");
    const masked = localPart
      ? localPart.length <= 2
        ? localPart[0] + "*"
        : localPart[0] + "*".repeat(Math.max(1, localPart.length - 2)) + localPart[localPart.length - 1]
      : emailParam;
    return `${masked}@${domain || ""}`;
  });
  const [otpDigits, setOtpDigits] = useState(() => (otpParam && /^\d{6}$/.test(otpParam) ? otpParam.split("") : ["", "", "", "", "", ""]));
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [resendCooldown, setResendCooldown] = useState(0);
  const [devOtp, setDevOtp] = useState("");
  const [hasSmtp, setHasSmtp] = useState(true);
  const [copiedToast, setCopiedToast] = useState("");

  const requestPasswordResetOtp = useAuthStore((s) => s.requestPasswordResetOtp);
  const verifyPasswordResetOtp = useAuthStore((s) => s.verifyPasswordResetOtp);
  const resetPasswordWithOtp = useAuthStore((s) => s.resetPasswordWithOtp);
  const theme = useThemeStore((s) => s.theme);
  const toggleTheme = useThemeStore((s) => s.toggleTheme);
  const navigate = useNavigate();

  // Handle 1-click clipboard copy from email link
  useEffect(() => {
    const otp = searchParams.get("otp");
    if (otp && /^\d{6}$/.test(otp)) {
      try {
        navigator.clipboard?.writeText(otp);
        queueMicrotask(() => {
          setCopiedToast("Code copied to clipboard & auto-filled!");
        });
        const timer = setTimeout(() => setCopiedToast(""), 4000);
        return () => clearTimeout(timer);
      } catch {}
    }
  }, [searchParams]);

  const handleCopyCode = (codeToCopy) => {
    const code = codeToCopy || otpDigits.join("") || devOtp;
    if (code) {
      try {
        navigator.clipboard?.writeText(code);
        setCopiedToast("Code copied to clipboard!");
        setTimeout(() => setCopiedToast(""), 3000);
      } catch {}
    }
  };

  const otpInputRefs = useRef([]);

  // Resend cooldown timer
  useEffect(() => {
    let timer;
    if (resendCooldown > 0) {
      timer = setInterval(() => {
        setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
      }, 1000);
    }
    return () => clearInterval(timer);
  }, [resendCooldown]);

  // Step 1: Request OTP
  const handleRequestOtp = async (e) => {
    if (e) e.preventDefault();
    setErrorMessage("");

    const cleanInput = identifier.trim();
    if (!cleanInput) {
      setErrorMessage("Please enter your registered email address or username.");
      return;
    }

    setIsLoading(true);
    try {
      const res = await requestPasswordResetOtp(cleanInput);
      setResolvedEmail(res.email);
      setMaskedEmail(res.maskedEmail || res.email);
      setDevOtp(res.devOtp || "");
      setHasSmtp(res.hasSmtp !== false);
      setStep(2);
      setResendCooldown(60);
      setOtpDigits(["", "", "", "", "", ""]);
      setTimeout(() => otpInputRefs.current[0]?.focus(), 150);
    } catch (err) {
      setErrorMessage(err?.response?.data?.message || err?.message || "Failed to send verification code. Please verify your details.");
    } finally {
      setIsLoading(false);
    }
  };

  // Step 2: Handle OTP input changes
  const handleOtpChange = (index, value) => {
    // Only accept numeric characters
    const cleaned = value.replace(/[^0-9]/g, "");
    if (!cleaned) {
      const newDigits = [...otpDigits];
      newDigits[index] = "";
      setOtpDigits(newDigits);
      return;
    }

    // Handle paste of full 6-digit code
    if (cleaned.length > 1) {
      const pasted = cleaned.slice(0, 6).split("");
      const newDigits = [...otpDigits];
      pasted.forEach((char, i) => {
        newDigits[i] = char;
      });
      setOtpDigits(newDigits);
      const nextIndex = Math.min(pasted.length, 5);
      otpInputRefs.current[nextIndex]?.focus();
      return;
    }

    const newDigits = [...otpDigits];
    newDigits[index] = cleaned[0];
    setOtpDigits(newDigits);

    // Auto-advance to next box
    if (index < 5 && cleaned[0]) {
      otpInputRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpKeyDown = (index, e) => {
    if (e.key === "Backspace" && !otpDigits[index] && index > 0) {
      otpInputRefs.current[index - 1]?.focus();
    }
  };

  const handleVerifyOtp = async (e) => {
    if (e) e.preventDefault();
    setErrorMessage("");
    const enteredOtp = otpDigits.join("");
    if (enteredOtp.length !== 6) {
      setErrorMessage("Please enter the complete 6-digit verification code.");
      return;
    }

    setIsLoading(true);
    try {
      await verifyPasswordResetOtp(resolvedEmail, enteredOtp);
      setStep(3);
    } catch (err) {
      setErrorMessage(err?.response?.data?.message || err?.message || "Invalid or expired verification code.");
    } finally {
      setIsLoading(false);
    }
  };

  // Step 3: Complete Password Reset
  const handleResetPassword = async (e) => {
    if (e) e.preventDefault();
    setErrorMessage("");

    if (!newPassword || newPassword.length < 6) {
      setErrorMessage("Password must be at least 6 characters long.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMessage("Passwords do not match. Please re-enter.");
      return;
    }

    setIsLoading(true);
    try {
      const enteredOtp = otpDigits.join("");
      await resetPasswordWithOtp(resolvedEmail, enteredOtp, newPassword);
      setStep(4);
    } catch (err) {
      setErrorMessage(err?.response?.data?.message || err?.message || "Failed to reset password. Please try again.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="flex h-[100dvh] w-full bg-[rgb(var(--bg-app-rgb))] overflow-hidden select-none font-sans relative">
      {/* ── Top Header Navigation Bar ── */}
      <div className="account-nav absolute top-[max(1rem,env(safe-area-inset-top))] left-4 right-4 sm:top-[max(1.25rem,env(safe-area-inset-top))] sm:left-6 sm:right-6 flex items-center justify-between z-50 pointer-events-none">
        <div className="pointer-events-auto">
          <Link
            to="/login"
            className="p-2 sm:p-2.5 rounded-full glass-input hover:bg-[var(--glass-active)] text-theme-muted hover:text-theme-main transition-[background-color,border-color,color,opacity,transform] active:scale-90 cursor-pointer shadow-sm border border-black/10 dark:border-white/10 flex items-center gap-1.5 text-xs font-semibold"
            title="Back to Sign In"
          >
            <ArrowLeft size={16} />
            <span>Sign In</span>
          </Link>
        </div>

        <div className="pointer-events-auto">
          <button
            onClick={toggleTheme}
            className="p-2.5 sm:p-3 rounded-full glass-input hover:bg-[var(--glass-active)] text-theme-muted hover:text-theme-main transition-[background-color,border-color,color,opacity,transform] active:scale-90 cursor-pointer shadow-sm border border-black/10 dark:border-white/10"
            title={theme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode"}
            type="button"
           aria-label={theme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode"}>
            {theme === "dark" ? <Sun size={19} className="text-accent-primary" /> : <Moon size={19} className="text-accent-primary" />}
          </button>
        </div>
      </div>

      {/* ── Desktop Left Panel: Interactive Visual Experience ── */}
      <div className="account-art hidden lg:flex w-[55%] items-center justify-center text-center">
        <PulseBackdrop />
        <div className="flex flex-col items-center px-8">
          <h1>Get back into <span>Pulse</span></h1>
          <p>Check your email for a one-time code to reset your password.</p>
        </div>
      </div>

      {/* ── Right Panel: Recovery Steps Form ── */}
      <div className="account-panel w-full lg:w-[45%] h-full flex flex-col z-20 glass-surface shadow-[-20px_0_40px_rgba(0,0,0,0.05)] border-l border-[var(--glass-border)] bg-[rgb(var(--bg-app-rgb))]">
        <PulseBackdrop />
        <div className="account-scroll flex-1 overflow-y-auto flex flex-col justify-center px-5 sm:px-10 md:px-14 lg:px-20 pt-[max(4rem,calc(env(safe-area-inset-top)+3.25rem))] pb-[max(4rem,calc(env(safe-area-inset-bottom)+1.5rem))] sm:py-12">
          <div className="w-full max-w-[420px] mx-auto animate-slide-up">
            
            {/* Mobile Header with Logo */}
            <div className="flex items-center gap-3 mb-6 lg:hidden justify-center">
              <PulseLogo className="w-12 h-12 object-contain drop-shadow" />
              <span className="text-2xl font-extrabold tracking-tight text-theme-main">Pulse</span>
            </div>

            {/* Stepper Header Indicator */}
            {step < 4 && (
              <div className="reset-progress flex items-center justify-between mb-8 px-2">
                {[1, 2, 3].map((s) => (
                  <div key={s} aria-current={step === s ? "step" : undefined} className="flex items-center flex-1 last:flex-none">
                    <div
                      className={`w-8 h-8 rounded-full flex items-center justify-center font-bold text-xs transition-[background-color,border-color,color,opacity,transform] ${
                        step === s
                          ? "bg-[var(--mobile-action)] text-white font-bold scale-105"
                          : step > s
                          ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/40"
                          : "glass-input text-theme-muted border border-white/10"
                      }`}
                    >
                      {step > s ? <CheckCircle2 size={16} /> : s}
                    </div>
                    {s < 3 && (
                      <div
                        className={`h-[2px] flex-1 mx-2 transition-[background-color,border-color,color,opacity,transform] ${
                          step > s ? "bg-emerald-400/50" : "bg-white/10 dark:bg-white/5"
                        }`}
                      />
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Copied Success Toast */}
            {copiedToast && (
              <div className="mb-6 p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-sm flex items-center gap-3 animate-fade-in shadow-[0_0_20px_rgba(16,185,129,0.15)]">
                <CheckCircle2 size={18} className="text-emerald-400 flex-shrink-0" />
                <span className="font-semibold">{copiedToast}</span>
              </div>
            )}

            {/* Error Banner */}
            {errorMessage && (
              <div className="mb-6 p-4 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-500 dark:text-red-400 text-sm flex items-start gap-3 animate-fade-in">
                <AlertCircle size={18} className="text-red-500 dark:text-red-400 flex-shrink-0 mt-0.5" />
                <span className="leading-snug">{errorMessage}</span>
              </div>
            )}

            {/* ────────── STEP 1: Enter Email or Username ────────── */}
            {step === 1 && (
              <div>
                <div className="mb-8 text-center lg:text-left">
                  <h2 className="text-3xl font-extrabold text-theme-main tracking-tight mb-2">Forgot Password?</h2>
                  <p className="text-theme-muted text-sm leading-relaxed">
                    Enter your email or username to get a six-digit verification code.
                  </p>
                </div>

                <form onSubmit={handleRequestOtp} noValidate className="space-y-5">
                  <div className="space-y-2">
                    <label htmlFor="reset-account" className="text-[11px] font-bold text-theme-muted tracking-wider uppercase">
                      Email or Username
                    </label>
                    <div className="relative group">
                      <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
                        <Mail className="size-5 text-theme-muted group-focus-within:text-accent-primary transition-colors" />
                      </div>
                      <input id="reset-account"
                        type="text"
                        className="w-full pl-11 pr-4 py-3.5 rounded-2xl glass-input text-theme-main placeholder:text-theme-muted/50 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-accent-primary/20 transition-[background-color,border-color,color,opacity,transform] border border-black/10 dark:border-white/10"
                        placeholder="name@example.com or username"
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                        autoComplete="username"
                        autoFocus
                        required
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={isLoading}
                    className="w-full py-4 px-6 rounded-2xl bg-[var(--mobile-action)] text-white font-bold text-sm shadow-xl active:scale-[0.98] hover:opacity-90 transition-[background-color,border-color,color,opacity,transform] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed mt-2"
                  >
                    {isLoading ? (
                      <>
                        <Loader className="size-5 animate-spin" />
                        <span>Sending OTP...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="size-4 text-accent-primary" />
                        <span>Send Verification Code</span>
                      </>
                    )}
                  </button>
                </form>

                <div className="mt-8 text-center">
                  <p className="text-sm text-theme-muted">
                    Remembered your password?{" "}
                    <Link to="/login" className="font-semibold text-theme-main hover:underline">
                      Back to Sign In
                    </Link>
                  </p>
                </div>
              </div>
            )}

            {/* ────────── STEP 2: Enter 6-Digit OTP ────────── */}
            {step === 2 && (
              <div>
                <div className="mb-6 text-center lg:text-left">
                  <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-accent-primary/10 border border-accent-primary/20 text-accent-primary text-xs font-semibold mb-3">
                    <KeyRound size={13} />
                    <span>Check your email</span>
                  </div>
                  <h2 className="text-3xl font-extrabold text-theme-main tracking-tight mb-2">Enter Verification Code</h2>
                  <p className="text-theme-muted text-sm leading-relaxed">
                    We sent a 6-digit code to <strong className="text-theme-main font-semibold">{maskedEmail}</strong>. Enter it below to continue.
                  </p>

                  {devOtp ? (
                    <div className="mt-4 p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/25 text-amber-500 dark:text-amber-300 text-xs flex flex-col gap-2 animate-fade-in">
                      <div className="flex items-center justify-between">
                        <span className="font-bold flex items-center gap-1.5 text-xs text-theme-main">
                          <Sparkles size={14} className="text-accent-primary" />
                          <span>Dev Code:</span>
                          <strong className="text-base font-mono tracking-widest text-accent-primary">{devOtp}</strong>
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setOtpDigits(devOtp.split(""));
                          }}
                          className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 font-semibold text-[11px] transition-[background-color,border-color,color,opacity,transform] cursor-pointer"
                        >
                          Auto-fill
                        </button>
                      </div>
                      <span className="text-theme-muted text-[10.5px] leading-tight">
                        No SMTP email configured in .env yet. To send real emails to your Gmail inbox, add SMTP_USER & SMTP_PASS in server/.env.
                      </span>
                    </div>
                  ) : !hasSmtp ? (
                    <div className="mt-3 p-3 rounded-xl bg-accent-primary/10 border border-accent-primary/20 text-theme-muted text-xs">
                      <span><EmojiSpan text="💡" /> <strong>Local Dev Note:</strong> Check your server terminal window where the OTP code is printed.</span>
                    </div>
                  ) : null}
                </div>

                <form onSubmit={handleVerifyOtp} noValidate className="space-y-6">
                  {/* 6 Digit Input Group */}
                  <div className="flex items-center justify-between gap-2 sm:gap-3 py-2">
                    {otpDigits.map((digit, idx) => (
                      <input
                        key={idx}
                        aria-label={`Code digit ${idx + 1}`}
                        ref={(el) => (otpInputRefs.current[idx] = el)}
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        value={digit}
                        onChange={(e) => handleOtpChange(idx, e.target.value)}
                        onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                        className="w-12 h-14 sm:w-14 sm:h-16 text-center text-2xl font-extrabold rounded-2xl glass-input text-theme-main focus:outline-none focus:ring-2 focus:ring-accent-primary/40 focus:border-accent-primary border border-black/10 dark:border-white/10 transition-[background-color,border-color,color,opacity,transform] selection:bg-transparent"
                      />
                    ))}
                  </div>

                  {otpDigits.join("").length === 6 && (
                    <div className="flex justify-end -mt-3 mb-1">
                      <button
                        type="button"
                        onClick={() => handleCopyCode()}
                        className="text-xs text-theme-muted hover:text-accent-primary flex items-center gap-1 font-medium transition-colors cursor-pointer"
                      >
                        <Copy size={13} />
                        <span>Copy code</span>
                      </button>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={isLoading || otpDigits.join("").length !== 6}
                    className="w-full py-4 px-6 rounded-2xl bg-[var(--mobile-action)] text-white font-bold text-sm shadow-xl active:scale-[0.98] hover:opacity-90 transition-[background-color,border-color,color,opacity,transform] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isLoading ? (
                      <>
                        <Loader className="size-5 animate-spin" />
                        <span>Verifying...</span>
                      </>
                    ) : (
                      <span>Verify Code</span>
                    )}
                  </button>

                  {/* Resend and Edit Email Controls */}
                  <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2 text-xs text-theme-muted">
                    <button
                      type="button"
                      disabled={resendCooldown > 0 || isLoading}
                      onClick={handleRequestOtp}
                      className="flex items-center gap-1.5 font-semibold text-theme-main hover:text-accent-primary transition-colors disabled:opacity-50 disabled:hover:text-theme-muted cursor-pointer"
                    >
                      <RefreshCw size={13} className={isLoading ? "animate-spin" : ""} />
                      {resendCooldown > 0 ? (
                        <span>Resend code in {resendCooldown}s</span>
                      ) : (
                        <span>Resend OTP Code</span>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setStep(1);
                        setErrorMessage("");
                      }}
                      className="hover:underline cursor-pointer"
                    >
                      Change email or username
                    </button>
                  </div>
                </form>
              </div>
            )}

            {/* ────────── STEP 3: Enter New Password ────────── */}
            {step === 3 && (
              <div>
                <div className="mb-6 text-center lg:text-left">
                  <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs font-semibold mb-3">
                    <ShieldCheck size={13} />
                    <span>Identity Verified</span>
                  </div>
                  <h2 className="text-3xl font-extrabold text-theme-main tracking-tight mb-2">Create New Password</h2>
                  <p className="text-theme-muted text-sm leading-relaxed">
                    Choose a strong password with at least 6 characters to secure your account.
                  </p>
                </div>

                <form onSubmit={handleResetPassword} noValidate className="space-y-5">
                  {/* New Password */}
                  <div className="space-y-2">
                    <label htmlFor="reset-new-password" className="text-[11px] font-bold text-theme-muted tracking-wider uppercase">
                      New Password
                    </label>
                    <div className="relative group">
                      <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
                        <Lock className="size-5 text-theme-muted group-focus-within:text-accent-primary transition-colors" />
                      </div>
                      <input
                        id="reset-new-password" type={showPassword ? "text" : "password"}
                        className="w-full pl-11 pr-11 py-3.5 rounded-2xl glass-input text-theme-main placeholder:text-theme-muted/50 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-accent-primary/20 transition-[background-color,border-color,color,opacity,transform] border border-black/10 dark:border-white/10"
                        placeholder="At least 6 characters"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        autoComplete="new-password"
                        autoFocus
                        required
                      />
                      <button
                        type="button"
                        className="absolute inset-y-0 right-0 pr-4 flex items-center text-theme-muted hover:text-theme-main transition-colors cursor-pointer"
                        aria-label={showPassword ? "Hide password" : "Show password"}
                        onClick={() => setShowPassword(!showPassword)}
                      >
                        {showPassword ? <EyeOff className="size-5" /> : <Eye className="size-5 text-theme-muted/50" />}
                      </button>
                    </div>
                  </div>

                  {/* Confirm Password */}
                  <div className="space-y-2">
                    <label htmlFor="reset-confirm-password" className="text-[11px] font-bold text-theme-muted tracking-wider uppercase">
                      Confirm New Password
                    </label>
                    <div className="relative group">
                      <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
                        <Lock className="size-5 text-theme-muted group-focus-within:text-accent-primary transition-colors" />
                      </div>
                      <input
                        id="reset-confirm-password" type={showConfirmPassword ? "text" : "password"}
                        className="w-full pl-11 pr-11 py-3.5 rounded-2xl glass-input text-theme-main placeholder:text-theme-muted/50 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-accent-primary/20 transition-[background-color,border-color,color,opacity,transform] border border-black/10 dark:border-white/10"
                        placeholder="Re-enter your password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        autoComplete="new-password"
                        required
                      />
                      <button
                        type="button"
                        className="absolute inset-y-0 right-0 pr-4 flex items-center text-theme-muted hover:text-theme-main transition-colors cursor-pointer"
                        aria-label={showConfirmPassword ? "Hide password" : "Show password"}
                        onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                      >
                        {showConfirmPassword ? <EyeOff className="size-5" /> : <Eye className="size-5 text-theme-muted/50" />}
                      </button>
                    </div>
                  </div>

                  {/* Password Match Indicator */}
                  {confirmPassword && (
                    <div className="flex items-center gap-1.5 text-xs">
                      {newPassword === confirmPassword ? (
                        <span className="text-emerald-400 flex items-center gap-1 font-semibold">
                          <CheckCircle2 size={13} /> Passwords match
                        </span>
                      ) : (
                        <span className="text-rose-400 flex items-center gap-1">
                          <AlertCircle size={13} /> Passwords do not match
                        </span>
                      )}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={isLoading || !newPassword || newPassword !== confirmPassword || newPassword.length < 6}
                    className="w-full py-4 px-6 rounded-2xl bg-[var(--mobile-action)] text-white font-bold text-sm shadow-xl active:scale-[0.98] hover:opacity-90 transition-[background-color,border-color,color,opacity,transform] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed mt-2"
                  >
                    {isLoading ? (
                      <>
                        <Loader className="size-5 animate-spin" />
                        <span>Updating Password...</span>
                      </>
                    ) : (
                      <span>Save & Update Password</span>
                    )}
                  </button>
                </form>
              </div>
            )}

            {/* ────────── STEP 4: Success Confirmation ────────── */}
            {step === 4 && (
              <div className="text-center py-4 animate-scale-up">
                <div className="w-20 h-20 mx-auto rounded-full bg-emerald-500/10 border-2 border-emerald-400/40 flex items-center justify-center mb-6 shadow-[0_0_30px_rgba(16,185,129,0.25)]">
                  <CheckCircle2 className="w-10 h-10 text-emerald-400" />
                </div>

                <h2 className="text-3xl font-extrabold text-theme-main tracking-tight mb-3">
                  Password Reset Complete!
                </h2>

                <p className="text-theme-muted text-sm leading-relaxed max-w-sm mx-auto mb-8">
                  Your Pulse Messenger account password has been safely updated. You can now sign in with your new credentials.
                </p>

                <button
                  type="button"
                  onClick={() => navigate("/login")}
                  className="w-full py-4 px-6 rounded-2xl bg-gradient-to-r from-accent-primary to-emerald-400 text-black font-extrabold text-sm shadow-[0_4px_25px_rgba(0,240,255,0.3)] active:scale-[0.98] hover:brightness-105 transition-[background-color,border-color,color,opacity,transform] flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>Sign In with New Password</span>
                </button>
              </div>
            )}

          </div>
        </div>
      </div>
    </div>
  );
};

export default ForgotPasswordPage;
