import express from "express";
import rateLimit from "express-rate-limit";
import { protectRoute } from "../middleware/auth.middleware.js";
import {
  registerDeviceKey,
  getMyDeviceKeys,
  getUserDeviceKeys,
  revokeDeviceKey,
  getGroupMemberKeys,
  distributeGroupSenderKey,
  getMyGroupSenderKeys,
} from "../controllers/keys.controller.js";

const router = express.Router();

const keyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: process.env.NODE_ENV === "test" ? 1000 : 120,
  standardHeaders: true,
  legacyHeaders: false,
});

router.use(protectRoute, keyLimiter);
router.post("/device", registerDeviceKey);
router.get("/me", getMyDeviceKeys);
router.get("/user/:userId", getUserDeviceKeys);
router.delete("/device/:deviceId", revokeDeviceKey);
router.get("/group/:roomId/members", getGroupMemberKeys);
router.post("/group/:roomId/distribute", distributeGroupSenderKey);
router.get("/group/:roomId/me", getMyGroupSenderKeys);

export default router;
