import React, { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { api, API } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import {
  Camera, IdentificationCard, Shield, CheckCircle,
  UploadSimple, Warning, Clock,
} from "@phosphor-icons/react";

/**
 * Model onboarding wizard: photos → identity → address → submit
 * Skipped/blocked if already approved; if pending shows a waiting state;
 * if rejected shows reason and allows resubmit.
 */
export default function ModelOnboarding() {
  const nav = useNavigate();
  const { user, setUser } = useAuth();
  const [step, setStep] = useState(0);
  const [status, setStatus] = useState(null);
  const [rejectionReason, setRejectionReason] = useState(null);
  const [photoUrl, setPhotoUrl] = useState(user?.photo_url || "");
  const [idDocPath, setIdDocPath] = useState("");
  const [selfiePath, setSelfiePath] = useState("");
  const [legalName, setLegalName] = useState("");
  const [dob, setDob] = useState("");
  const [country, setCountry] = useState(user?.country || "");
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!user || user.role !== "model") { nav("/model/login"); return; }
    api.get("/model/onboarding/status").then(({ data }) => {
      setStatus(data.kyc_status);
      setRejectionReason(data.kyc_rejection_reason);
      if (data.kyc_status === "approved") nav("/model/dashboard");
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const uploadFile = async (file) => {
    if (!file) return null;
    const form = new FormData();
    form.append("file", file);
    const token = localStorage.getItem("gm_token");
    const res = await fetch(`${API}/upload/image`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    if (!res.ok) {
      toast.error(`Upload failed (${res.status})`);
      return null;
    }
    const data = await res.json();
    return data.path;
  };

  const submit = async () => {
    if (!legalName || !dob || !country || !address || !idDocPath || !selfiePath) {
      toast.error("Complete all steps first");
      return;
    }
    setBusy(true);
    try {
      await api.post("/model/kyc/submit", {
        legal_name: legalName,
        dob,
        country,
        address,
        id_doc_url: idDocPath,
        selfie_url: selfiePath,
        additional_photos: photoUrl ? [photoUrl] : [],
      });
      if (photoUrl) {
        await api.patch("/model/photos", { photo_url: fullFileUrl(photoUrl) });
      }
      toast.success("KYC submitted — we'll review within 24 hours");
      setStatus("pending");
    } catch (e) {
      toast.error(e.response?.data?.detail || "Submit failed");
    } finally { setBusy(false); }
  };

  const fullFileUrl = (p) => (p?.startsWith("http") ? p : `${API}/files/${p}`);

  if (status === "pending") {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-[#050507]">
        <div className="max-w-md w-full rounded-3xl bg-[#121217] border border-white/[0.06] p-8 text-center">
          <div className="w-16 h-16 rounded-full brand-gradient grid place-items-center mx-auto shadow-xl">
            <Clock size={30} weight="duotone" className="text-white" />
          </div>
          <h1 className="font-display text-3xl font-black text-white mt-4">Under Review</h1>
          <p className="text-white/60 mt-2">
            Thanks for submitting your KYC. Our team reviews new models within 24 hours.
            You'll get a notification here when approved.
          </p>
          <Button
            data-testid="onboarding-check"
            onClick={() => window.location.reload()}
            className="mt-6 w-full h-11 rounded-full bg-white text-black font-bold"
          >
            Refresh status
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#050507] pb-10">
      <header className="px-5 py-4 flex items-center gap-3">
        <div className="w-10 h-10 rounded-2xl brand-gradient grid place-items-center">
          <Shield size={20} weight="fill" className="text-white" />
        </div>
        <div>
          <p className="text-white font-display font-black text-lg leading-tight">Get Verified</p>
          <p className="text-white/50 text-xs">Complete KYC before going live</p>
        </div>
      </header>

      {status === "rejected" && rejectionReason && (
        <div className="mx-5 mb-3 rounded-xl bg-red-500/10 border border-red-500/40 p-3">
          <p className="text-red-300 text-sm flex items-start gap-2">
            <Warning size={18} weight="fill" className="text-red-400 shrink-0 mt-0.5" />
            <span><b>Previous submission rejected:</b> {rejectionReason}</span>
          </p>
        </div>
      )}

      {/* Stepper */}
      <div className="px-5 mb-4 flex items-center gap-2">
        {["Photo", "ID", "Address"].map((s, i) => (
          <div key={s} className="flex-1 flex items-center gap-2">
            <div
              data-testid={`step-indicator-${i}`}
              className={`w-8 h-8 rounded-full grid place-items-center text-xs font-bold ${
                i <= step ? "brand-gradient text-white" : "bg-white/5 text-white/40 border border-white/10"
              }`}
            >{i + 1}</div>
            <span className={`text-xs ${i <= step ? "text-white font-bold" : "text-white/40"}`}>{s}</span>
          </div>
        ))}
      </div>

      <div className="mx-5 rounded-2xl bg-[#121217] border border-white/[0.06] p-5 space-y-4">
        {step === 0 && (
          <>
            <h2 className="font-display font-bold text-xl text-white">Profile photo</h2>
            <p className="text-white/60 text-sm">Upload a clear headshot users will see first.</p>
            <ImagePicker
              testid="upload-photo"
              value={photoUrl}
              onChange={(p) => setPhotoUrl(p)}
              upload={uploadFile}
              hint="JPG/PNG · < 10 MB"
            />
            <Button
              data-testid="step-next-0"
              disabled={!photoUrl}
              onClick={() => setStep(1)}
              className="w-full h-11 rounded-full brand-gradient text-white font-bold"
            >Continue →</Button>
          </>
        )}
        {step === 1 && (
          <>
            <h2 className="font-display font-bold text-xl text-white flex items-center gap-2">
              <IdentificationCard size={22} weight="duotone" className="text-[#FF2A9D]" /> Identity
            </h2>
            <Input
              data-testid="input-legal-name"
              placeholder="Legal name (as on ID)"
              value={legalName} onChange={(e) => setLegalName(e.target.value)}
              className="h-11 bg-black/40 border-white/10"
            />
            <Input
              data-testid="input-dob" type="date"
              value={dob} onChange={(e) => setDob(e.target.value)}
              className="h-11 bg-black/40 border-white/10 text-white"
            />
            <div>
              <p className="text-white/50 text-xs uppercase tracking-widest font-bold mb-1">Government ID</p>
              <ImagePicker
                testid="upload-id"
                value={idDocPath}
                onChange={(p) => setIdDocPath(p)}
                upload={uploadFile}
                hint="Passport, driver's license, or national ID"
              />
            </div>
            <div>
              <p className="text-white/50 text-xs uppercase tracking-widest font-bold mb-1">Selfie holding ID</p>
              <ImagePicker
                testid="upload-selfie"
                value={selfiePath}
                onChange={(p) => setSelfiePath(p)}
                upload={uploadFile}
                hint="Face + ID visible in the same photo"
              />
            </div>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={() => setStep(0)} className="flex-1 h-11 rounded-full bg-white/5 text-white">
                ← Back
              </Button>
              <Button
                data-testid="step-next-1"
                disabled={!legalName || !dob || !idDocPath || !selfiePath}
                onClick={() => setStep(2)}
                className="flex-1 h-11 rounded-full brand-gradient text-white font-bold"
              >Continue →</Button>
            </div>
          </>
        )}
        {step === 2 && (
          <>
            <h2 className="font-display font-bold text-xl text-white">Address</h2>
            <Input
              data-testid="input-country"
              placeholder="Country" value={country}
              onChange={(e) => setCountry(e.target.value)}
              className="h-11 bg-black/40 border-white/10"
            />
            <Textarea
              data-testid="input-address"
              placeholder="Full residential address" rows={3}
              value={address} onChange={(e) => setAddress(e.target.value)}
              className="bg-black/40 border-white/10 text-white"
            />
            <div className="rounded-xl bg-black/40 border border-white/10 p-3 text-xs text-white/60">
              <p className="text-white/80 font-semibold mb-1">By submitting you confirm:</p>
              <ul className="space-y-1 list-disc pl-4">
                <li>All information is accurate</li>
                <li>You are 18+ and legally able to work</li>
                <li>You consent to identity verification</li>
              </ul>
            </div>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={() => setStep(1)} className="flex-1 h-11 rounded-full bg-white/5 text-white">
                ← Back
              </Button>
              <Button
                data-testid="submit-kyc"
                disabled={busy}
                onClick={submit}
                className="flex-1 h-11 rounded-full brand-gradient text-white font-bold shadow-lg"
              >
                {busy ? "Submitting…" : "Submit for review"}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function ImagePicker({ testid, value, onChange, upload, hint }) {
  const [uploading, setUploading] = useState(false);
  const url = value?.startsWith("http") ? value : (value ? `${API}/files/${value}` : null);
  return (
    <label
      data-testid={testid}
      className="block rounded-2xl border-2 border-dashed border-white/15 hover:border-[#FF2A9D]/40 transition-colors cursor-pointer overflow-hidden bg-black/40"
    >
      {url ? (
        <div className="relative aspect-video">
          <img src={url} alt="upload" className="w-full h-full object-cover" />
          <div className="absolute inset-0 bg-black/40 opacity-0 hover:opacity-100 transition-opacity grid place-items-center">
            <p className="text-white text-sm font-bold">Replace image</p>
          </div>
        </div>
      ) : (
        <div className="aspect-video grid place-items-center text-white/50">
          {uploading ? (
            <div className="text-center">
              <div className="w-8 h-8 rounded-full border-2 border-white/20 border-t-[#FF2A9D] animate-spin mx-auto mb-2" />
              <p className="text-xs">Uploading…</p>
            </div>
          ) : (
            <div className="text-center">
              <UploadSimple size={36} weight="duotone" className="mx-auto mb-2 text-[#FF2A9D]" />
              <p className="text-sm font-semibold text-white/70">Tap to upload</p>
              <p className="text-[10px] text-white/40 mt-1">{hint}</p>
            </div>
          )}
        </div>
      )}
      <input
        type="file"
        accept="image/*"
        className="hidden"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          setUploading(true);
          const path = await upload(file);
          setUploading(false);
          if (path) onChange(path);
        }}
      />
    </label>
  );
}
