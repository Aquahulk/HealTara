"use client";

import { useState } from "react";
import Link from "next/link";
import { jwtDecode } from "jwt-decode";

const API_URL = ""; // use relative URLs with Next.js dev rewrites

export default function SlotAdminLoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const handleLogin = async () => {
    setMessage(null);
    if (!email || !password) {
      setMessage("Please enter email and password");
      return;
    }
    try {
      setLoading(true);
      const res = await fetch(`/api/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ message: "Login failed" }));
        throw new Error(err.message || "Login failed");
      }
      const data = await res.json();
      const token = data?.token;
      if (!token) throw new Error("No token returned");
      const decoded: any = jwtDecode(token);
      const role = decoded?.role;
      if (role !== "SLOT_ADMIN" && role !== "ADMIN") {
        throw new Error("This login is only for Slot Admin or Admin accounts");
      }
      localStorage.setItem("slotAdminToken", token); // Keep for backward compatibility
      localStorage.setItem("authToken", token); // Use the correct key that AuthContext looks for
      localStorage.setItem("user", JSON.stringify({ id: decoded.userId, email: decoded.email, role: decoded.role }));
      window.location.href = "/slot-admin";
    } catch (e: any) {
      setMessage(e?.message || "Login failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 flex items-center justify-center p-6">
      <div className="bg-white shadow-2xl rounded-3xl w-full max-w-md overflow-hidden">
        <div className="bg-gradient-to-r from-teal-500 via-blue-600 to-violet-600 p-6 text-white">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.svg" alt="HealTara" className="h-10 w-auto bg-white/90 rounded-lg px-2 py-1 mb-3" />
          <h1 className="text-2xl font-black">Slot Admin</h1>
          <p className="text-white/85 text-sm">Doctors Management Panel · Sign in as Slot Admin or Admin</p>
        </div>
        <div className="p-6">

        {message && (
          <div className="mb-4 p-3 bg-yellow-100 text-yellow-800 rounded-lg">
            {message}
          </div>
        )}

        <div className="space-y-4">
          <div>
            <label className="block text-sm text-gray-700 mb-1">Email</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full border border-gray-300 rounded-xl px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
              placeholder="you@example.com"
            />
          </div>
          <div>
            <label className="block text-sm text-gray-700 mb-1">Password</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full border border-gray-300 rounded-xl px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
              placeholder="••••••••"
              onKeyDown={(e) => e.key === "Enter" && handleLogin()}
            />
          </div>
          <button
            onClick={handleLogin}
            disabled={loading}
            className="w-full bg-gradient-to-r from-teal-500 to-blue-600 hover:opacity-95 text-white font-bold py-3 px-4 rounded-xl transition disabled:opacity-50"
          >
            {loading ? "Signing in..." : "Sign In"}
          </button>
        </div>

        <div className="text-center mt-6 text-sm text-gray-600">
          Need help? Ask your doctor or hospital admin to set up your Slot Admin account in their dashboard.{" "}
          <Link href="/" className="text-blue-600 underline">Go home</Link>
        </div>
        </div>
      </div>
    </div>
  );
}