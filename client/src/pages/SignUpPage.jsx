import PulseBackdrop from "../components/PulseBackdrop";
import { useState } from "react";
import { useAuthStore } from "../store/useAuthStore";
import { useThemeStore } from "../store/useThemeStore";
import { suggestEmailCorrection } from "../lib/emailTypo";
import PulseLogo from "../components/PulseLogo";
import { Link, useNavigate } from "react-router-dom";
import {
  Loader,
  Lock,
  Eye,
  EyeOff,
  AlertCircle,
  Mail,
  User,
  Sun,
  Moon,
  ArrowLeft,
} from "lucide-react";

const USERNAME_RE = /^[a-zA-Z0-9_.-]+$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const SignUpPage = () => {
  const [formData, setFormData] = useState({ username: "", email: "", password: "" });
  const [showPassword, setShowPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const signup = useAuthStore((s) => s.signup);
  const isSigningUp = useAuthStore((s) => s.isSigningUp);
  const theme = useThemeStore((s) => s.theme);
  const toggleTheme = useThemeStore((s) => s.toggleTheme);
  const emailSuggestion = suggestEmailCorrection(formData.email);
  const navigate = useNavigate();

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMessage("");
    const username = formData.username.trim();
    const email = formData.email.trim().toLowerCase();
    const password = formData.password;
    if (!username || !email || !password.trim()) {
      setErrorMessage("All fields are required");
      return;
    }
    if (username.length < 3 || username.length > 30 || !USERNAME_RE.test(username)) {
      setErrorMessage("Username must be 3–30 characters using letters, numbers, dots, underscores, or hyphens (no spaces).");
      return;
    }
    if (email.length > 254 || !EMAIL_RE.test(email)) {
      setErrorMessage("Please enter a valid email address (e.g., name@example.com).");
      return;
    }
    if (password.length < 6 || password.length > 128) {
      setErrorMessage("Password must be 6–128 characters.");
      return;
    }
    try {
      await signup({ username, email, password });
    } catch (err) {
      if (err?.message === "Network Error" || err?.code === "ERR_NETWORK") {
        setErrorMessage("Network Error: Could not connect to the server. Please check your internet connection and try again.");
      } else {
        setErrorMessage(err?.response?.data?.message || err?.message || "Failed to create account");
      }
    }
  };

  return (
    <div className="flex h-[100dvh] w-full bg-[rgb(var(--bg-app-rgb))] overflow-hidden select-none font-sans relative">
      {/* ── Top Header Navigation Bar (Back to Welcome on Both Mobile & Laptop, and Theme Toggle) ── */}
      <div className="account-nav absolute top-[max(1rem,env(safe-area-inset-top))] left-4 right-4 sm:top-[max(1.25rem,env(safe-area-inset-top))] sm:left-6 sm:right-6 flex items-center justify-between z-50 pointer-events-none">
        <div className="pointer-events-auto">
          <button
            onClick={() => navigate("/welcome")}
            type="button"
            className="p-2 sm:p-2.5 rounded-full glass-input hover:bg-[var(--glass-active)] text-theme-muted hover:text-theme-main transition-[background-color,border-color,color,opacity,transform] active:scale-90 cursor-pointer shadow-sm border border-black/10 dark:border-white/10 flex items-center gap-1.5 text-xs font-semibold"
            title="Back to Welcome"
           aria-label="Back to Welcome">
            <ArrowLeft size={16} />
            <span>Welcome</span>
          </button>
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

      {/* ── Desktop Left Panel: Interactive Pulse Experience ── */}
      <div className="account-art hidden lg:flex w-[55%] items-center justify-center text-center">
        <PulseBackdrop />
        <div className="flex flex-col items-center px-8">
          <h1>Get started with <span>Pulse</span></h1>
          <p>Create an account to chat, share voice notes and start group calls.</p>
          <small>Created by Byreddy Rithwik Reddy</small>
        </div>
      </div>

      {/* ── Right / Form Panel (Responsive across Mobile and Laptop) ── */}
      <div className="account-panel w-full lg:w-[45%] h-full flex flex-col z-20 shadow-[-20px_0_40px_rgba(0,0,0,0.05)] border-l border-[var(--glass-border)] bg-[rgb(var(--bg-app-rgb))]">
        {/* Scrollable Form Container */}
        <PulseBackdrop />
        <div className="account-scroll flex-1 overflow-y-auto flex flex-col justify-center px-5 sm:px-10 md:px-14 lg:px-20 pt-[max(4rem,calc(env(safe-area-inset-top)+3.25rem))] pb-[max(4rem,calc(env(safe-area-inset-bottom)+1.5rem))] sm:py-12">
          <div className="w-full max-w-[400px] mx-auto animate-slide-up">
            {/* Mobile Header with Logo */}
            <div className="flex items-center gap-3 mb-6 lg:hidden justify-center">
              <PulseLogo className="w-12 h-12 object-contain drop-shadow" />
              <span className="text-2xl font-extrabold tracking-tight text-theme-main">Pulse</span>
            </div>

            <div className="mb-8 text-center lg:text-left">
              <h2 className="text-3xl font-extrabold text-theme-main tracking-tight mb-2">Create Account</h2>
              <p className="text-theme-muted text-sm">Join Pulse to start messaging.</p>
            </div>

            {/* Error Banner */}
            {errorMessage && (
              <div className="mb-6 p-4 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-500 dark:text-red-400 text-sm flex items-start gap-3 animate-fade-in">
                <AlertCircle size={18} className="text-red-500 dark:text-red-400 flex-shrink-0 mt-0.5" />
                <span className="leading-snug">{errorMessage}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} noValidate className="space-y-5">
              <div className="space-y-2">
                <label htmlFor="username" className="text-[11px] font-bold text-theme-muted tracking-wider uppercase">
                  Username
                </label>
                <div className="relative group">
                  <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
                    <User className="size-5 text-theme-muted group-focus-within:text-accent-primary transition-colors" />
                  </div>
                  <input id="username"
                    type="text"
                    className="w-full pl-11 pr-4 py-3.5 rounded-2xl glass-input text-theme-main placeholder:text-theme-muted/50 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-accent-primary/20 transition-[background-color,border-color,color,opacity,transform] border border-black/10 dark:border-white/10"
                    placeholder="johndoe"
                    aria-label="Username"
                    aria-describedby="username-hint"
                    maxLength={30}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={formData.username}
                    onChange={(e) => setFormData({ ...formData, username: e.target.value })}
                    autoComplete="username"
                    required
                  />
                </div>
                <p id="username-hint" className="text-[11px] text-theme-muted/80 px-1">
                  3–30 characters · letters, numbers, dots, underscores, or hyphens (no spaces)
                </p>
              </div>

              <div className="space-y-2">
                <label htmlFor="email" className="text-[11px] font-bold text-theme-muted tracking-wider uppercase">
                  Email
                </label>
                <div className="relative group">
                  <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
                    <Mail className="size-5 text-theme-muted group-focus-within:text-accent-primary transition-colors" />
                  </div>
                  <input id="email"
                    type="email"
                    className="w-full pl-11 pr-4 py-3.5 rounded-2xl glass-input text-theme-main placeholder:text-theme-muted/50 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-accent-primary/20 transition-[background-color,border-color,color,opacity,transform] border border-black/10 dark:border-white/10"
                    placeholder="name@example.com"
                    aria-label="Email"
                    maxLength={254}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    inputMode="email"
                    value={formData.email}
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                    autoComplete="email"
                    required
                  />
                </div>
                {emailSuggestion && (
                  <p className="text-[11px] text-amber-500 pl-1 flex items-center gap-1.5 flex-wrap">
                    <span>Did you mean</span>
                    <button
                      type="button"
                      onClick={() => setFormData((prev) => ({ ...prev, email: emailSuggestion }))}
                      className="font-semibold underline underline-offset-2 hover:text-amber-400 cursor-pointer"
                    >
                      {emailSuggestion}
                    </button>
                    <span>?</span>
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <label htmlFor="password" className="text-[11px] font-bold text-theme-muted tracking-wider uppercase">
                  Password
                </label>
                <div className="relative group">
                  <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
                    <Lock className="size-5 text-theme-muted group-focus-within:text-accent-primary transition-colors" />
                  </div>
                  <input id="password"
                    type={showPassword ? "text" : "password"}
                    className="w-full pl-11 pr-11 py-3.5 rounded-2xl glass-input text-theme-main placeholder:text-theme-muted/50 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-accent-primary/20 transition-[background-color,border-color,color,opacity,transform] border border-black/10 dark:border-white/10"
                    placeholder="••••••••"
                    aria-label="Password"
                    aria-describedby="password-hint"
                    maxLength={128}
                    value={formData.password}
                    onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                    autoComplete="new-password"
                    required
                  />
                  <button
                    type="button"
                    className="absolute inset-y-0 right-0 pr-4 flex items-center text-theme-muted hover:text-theme-main transition-colors cursor-pointer"
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    onClick={() => setShowPassword(!showPassword)}
                  >
                    {showPassword ? <EyeOff className="size-5" /> : <Eye className="size-5 text-theme-muted" />}
                  </button>
                </div>
                <p id="password-hint" className="text-[11px] text-theme-muted/80 px-1">
                  At least 6 characters
                </p>
              </div>

              <button
                type="submit"
                disabled={isSigningUp}
                className="w-full py-4 px-6 rounded-2xl bg-[var(--mobile-action)] text-white font-bold text-sm shadow-xl active:scale-[0.98] hover:opacity-90 transition-[background-color,border-color,color,opacity,transform] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed mt-2"
              >
                {isSigningUp ? (
                  <>
                    <Loader className="size-5 animate-spin" />
                    <span>Creating Account...</span>
                  </>
                ) : (
                  <span>Create Account</span>
                )}
              </button>
            </form>

            <div className="mt-8 text-center">
              <p className="text-sm text-theme-muted">
                Already have an account?{" "}
                <Link to="/login" className="font-semibold text-theme-main hover:underline">
                  Sign in
                </Link>
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default SignUpPage;


