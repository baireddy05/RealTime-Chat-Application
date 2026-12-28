import express from "express";
import rateLimit from "express-rate-limit";
import {
  login,
  logout,
  signup,
  checkAuth,
  updateProfile,
  getPublicProfile,
  forgotPassword,
  verifyOtp,
  resetPasswordWithOtp,
  copyOtpPage,
} from "../controllers/auth.controller.js";
import { protectRoute } from "../middleware/auth.middleware.js";

const router = express.Router();

// Separate rate limiters per auth flow so shared campus/carrier NAT IPs don't
// lock out new sign-ups due to unrelated login or password-reset traffic.
const isTestEnv = process.env.NODE_ENV === "test" || process.env.PLAYWRIGHT === "1";
const makeAuthLimiter = (max, message) =>
  rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: isTestEnv ? 1000 : max,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message },
  });

const signupLimiter = makeAuthLimiter(25, "Too many sign-up attempts from this network. Please try again in 15 minutes.");
const loginLimiter = makeAuthLimiter(60, "Too many sign-in attempts from this network. Please try again in 15 minutes.");
const recoveryLimiter = makeAuthLimiter(20, "Too many password reset attempts from this network. Please try again in 15 minutes.");

// Password recovery endpoints
router.post("/forgot-password", recoveryLimiter, forgotPassword);
router.post("/verify-otp", recoveryLimiter, verifyOtp);
router.post("/reset-password", recoveryLimiter, resetPasswordWithOtp);
router.get("/copy-code", copyOtpPage);

router.post("/signup", signupLimiter, signup);
router.post("/login", loginLimiter, login);
router.post("/logout", logout);

router.get("/check", protectRoute, checkAuth);
router.put("/update-profile", protectRoute, updateProfile);
router.get("/user/:id", protectRoute, getPublicProfile);

export default router;
