import axios from "axios";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
export const API = `${BACKEND_URL}/api`;

export const api = axios.create({ baseURL: API });

api.interceptors.request.use((cfg) => {
  const token = localStorage.getItem("gm_token");
  if (token) cfg.headers.Authorization = `Bearer ${token}`;
  return cfg;
});

api.interceptors.response.use(
  (r) => r,
  (err) => {
    const status = err.response?.status;
    const detail = err.response?.data?.detail || "";
    // Auto sign-out when the account has been disabled or IP blocked mid-session
    if (
      status === 403 &&
      (/disabled/i.test(detail) || /blocked/i.test(detail))
    ) {
      try {
        localStorage.removeItem("gm_token");
        localStorage.removeItem("gm_session");
      } catch {}
      if (!/(login|admin)/i.test(window.location.pathname)) {
        // Give the toast a beat to render
        setTimeout(() => { window.location.href = "/login"; }, 800);
      }
    }
    return Promise.reject(err);
  }
);
