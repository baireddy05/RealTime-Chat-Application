import axios from "axios";
import { getApiBaseUrl } from "./apiConfig.js";

export const axiosInstance = axios.create({
  baseURL: getApiBaseUrl(),
  withCredentials: true, // Crucial for sending/receiving secure cookies
  timeout: 45000, // 45 second safety timeout to accommodate free-tier cloud wakeups
});

// Automatically attach Authorization header from localStorage if available (handles cross-domain cookie blocks)
axiosInstance.interceptors.request.use((config) => {
  try {
    if (!config) return config;
    config.baseURL = getApiBaseUrl();
    config.headers = config.headers || {};
    const token = localStorage.getItem("pulse-token");
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
  } catch {}
  return config;
});

// On 401 (expired/invalid token), clear auth so the app returns to login instead of looping
axiosInstance.interceptors.response.use(
  (res) => res,
  (error) => {
    if (error?.response?.status === 401 && !error.config?._retryAuth) {
      const url = error.config?.url || "";
      // Don't trigger logout loop for auth check, credentials, or password recovery endpoints
      if (
        !url.includes("/auth/check") &&
        !url.includes("/auth/login") &&
        !url.includes("/auth/signup") &&
        !url.includes("/auth/forgot-password") &&
        !url.includes("/auth/verify-otp") &&
        !url.includes("/auth/reset-password")
      ) {
        try {
          // A late response from an earlier account must not sign out a new one.
          const current = localStorage.getItem("pulse-token");
          if (current && error.config.headers?.Authorization !== "Bearer " + current) {
            return Promise.reject(error);
          }
          localStorage.removeItem("pulse-token");
        } catch (err) {
          console.warn("[Auth] Failed to clear stored token on 401:", err?.message || err);
        }
        try {
          window.dispatchEvent(new CustomEvent("pulse:unauthorized"));
        } catch {}
      }
    }
    return Promise.reject(error);
  }
);
