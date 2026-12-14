import { createHmac } from "node:crypto";
import express from "express";
import { protectRoute } from "../middleware/auth.middleware.js";
import { getCallHistory, clearCallHistory } from "../controllers/call.controller.js";

const router = express.Router();

router.get("/ice", protectRoute, (req, res) => {
  res.set("Cache-Control", "no-store");
  const { TURN_HOST: host, TURN_SECRET: secret } = process.env;
  if (!host || !secret) return res.status(204).end();
  const username = Math.floor(Date.now() / 1000 + 3600) + ":" + req.user._id;
  res.json({
    urls: ["turn:" + host + ":3478?transport=udp", "turn:" + host + ":3478?transport=tcp"],
    username,
    credential: createHmac("sha1", secret).update(username).digest("base64"),
  });
});

router.get("/", protectRoute, getCallHistory);
router.delete("/", protectRoute, clearCallHistory);

export default router;
