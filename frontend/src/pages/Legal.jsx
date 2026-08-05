import React from "react";
import { useNavigate, useParams } from "react-router-dom";
import { CaretLeft } from "@phosphor-icons/react";

const CONTENT = {
  privacy: {
    title: "Privacy Policy",
    updated: "Effective February 2026",
    body: [
      { h: "Who we are", p: "GoMeet is a live video-chat platform that lets adults connect through 1-to-1 calls, live broadcasts, and messaging. This policy explains what we collect, why, and the choices you have." },
      { h: "Information we collect", p: "Account basics you provide (email, display name, avatar). Content you create (messages, gifts, coin purchases, calls). Device signals we need to run the service (IP address, approximate location from IP, browser type, timestamps, WebRTC connectivity data)." },
      { h: "How we use it", p: "To operate calls, deliver messages, process coin payments, moderate abuse, keep the community safe, and comply with legal obligations. We do not sell your personal data. We do not use your video/audio to train AI models." },
      { h: "Payment data", p: "Coin purchases are processed by our payment partner (currently Stripe). We never see your full card number — Stripe returns a token that we store instead. You can request deletion of your billing history at any time." },
      { h: "Live video & audio", p: "Live calls are peer-to-peer over WebRTC (Agora). We do not record calls by default. If a moderation issue is reported, short evidence snippets may be retained for up to 30 days for review, then deleted." },
      { h: "Sharing", p: "We share data only with (a) service providers under contract (payments, video, storage, translation), (b) law enforcement where legally required, and (c) other users only when you choose to (e.g. your display name in chats)." },
      { h: "Data retention", p: "Active-account data is kept while your account exists. When you delete your account, we remove your profile, chats, unlocks, blocked list, and coin balance within 30 days. Financial records are kept for the period required by tax law." },
      { h: "Your choices", p: "You can update your profile, block any model, and delete your account from Settings. You may also request an export of your data by contacting support." },
      { h: "Age restriction", p: "GoMeet is for adults 18+. If we learn a minor has created an account, we will terminate it and delete the data immediately." },
      { h: "International transfers", p: "Our servers may be located outside your country. We use standard contractual clauses and industry security practices to protect data in transit." },
      { h: "Contact", p: "Questions? Reach us in-app via Support → New ticket, or email privacy@gomeet.app." },
    ],
  },
  terms: {
    title: "Terms of Service",
    updated: "Effective February 2026",
    body: [
      { h: "Acceptance", p: "By creating a GoMeet account or using any part of the service, you agree to these Terms. If you don't agree, please stop using the app." },
      { h: "Eligibility", p: "You must be at least 18 years old and legally able to enter a binding contract in your country. Accounts violating this are terminated on discovery, and coin balances may be forfeited." },
      { h: "Your account", p: "Keep your credentials safe. You are responsible for activity on your account. Tell us right away if you suspect unauthorised access." },
      { h: "Coins & payments", p: "Coins are a prepaid in-app currency used to unlock private calls, gifts, and live-room entry. Coins have no cash value, are non-refundable except where required by law, and cannot be transferred between accounts. Prices and fees are shown before purchase." },
      { h: "Model earnings", p: "Models earn a 50% share of coins spent on their content, paid out in USD once the minimum payout threshold is reached and KYC is complete." },
      { h: "Acceptable use", p: "No harassment, hate speech, threats, doxxing, spam, scraping, or non-consensual sexual content. No content involving minors — any hint of this triggers immediate report to authorities. No impersonation of another person. No off-platform payment requests." },
      { h: "Content ownership", p: "You retain the rights to what you post. By using GoMeet you grant us a limited licence to transmit and display your content strictly to deliver the service (e.g. relay your video to your call partner)." },
      { h: "Suspension & termination", p: "We may suspend or terminate accounts that violate these Terms or applicable law. Serious violations can result in coin forfeiture and permanent IP bans." },
      { h: "Disclaimers", p: "The service is provided \"as is\". We don't guarantee uninterrupted or error-free operation. WebRTC quality depends on your network and device." },
      { h: "Liability", p: "To the maximum extent permitted by law, GoMeet's liability is capped at the coins you purchased in the 90 days before the incident, or USD $100, whichever is greater." },
      { h: "Governing law", p: "These Terms are governed by the laws of your country of residence, or if that is not permitted, by the laws of Delaware, USA. Disputes go through binding arbitration where lawful." },
      { h: "Changes", p: "We may update these Terms; material changes will be announced in-app. Continued use after the effective date means acceptance." },
    ],
  },
  community: {
    title: "Community Guidelines",
    updated: "Effective February 2026",
    body: [
      { h: "The vibe we're going for", p: "GoMeet is a place for adults to have fun, honest, consensual conversations. Everyone deserves to feel safe and respected — full stop." },
      { h: "Consent is the rule", p: "Ask before it gets intimate. If someone declines anything (going private, doing X on camera, sharing socials), the answer is 'no'. Pressuring, guilt-tripping, or repeating the ask counts as harassment." },
      { h: "18+ only, always", p: "Everyone on GoMeet must be 18 or older. If you suspect a minor is on the platform, report it immediately using Support → New ticket → \"Report minor\". We investigate within 24 h." },
      { h: "Zero tolerance", p: "The following will get your account permanently banned and, where appropriate, reported to law enforcement: content involving minors, non-consensual recording, threats of violence, doxxing, hate speech targeting protected classes, human trafficking references." },
      { h: "Keep it on-platform", p: "Do not ask users or models for off-app payments (Cash App, crypto, gift cards, bank transfers). Do not share personal phone numbers, home addresses or off-platform social handles to route around GoMeet's protections." },
      { h: "Be human, not a bot", p: "No scripted DM blasts. No fake personas designed to defraud. No AI-generated deepfakes of real people. If you're a model using a stage persona, make it clear on your profile." },
      { h: "Reporting", p: "Every user & message has a report button. We review reports 24/7. Reporting in good faith is protected — retaliating against a reporter is itself a violation." },
      { h: "Blocking", p: "You can block any model from your profile card or Settings → Blocked models. Blocking is silent and immediate — they can't call, message, or see your presence." },
      { h: "Consequences", p: "First-time minor issues get a warning. Repeat or serious issues get a suspension. Anything on the zero-tolerance list is an immediate permanent ban with no refund of coins." },
      { h: "We're listening", p: "If a rule feels unfair or missing, tell us. This is a living document and community input shapes it." },
    ],
  },
};

export default function Legal() {
  const nav = useNavigate();
  const { doc } = useParams();
  const meta = CONTENT[doc] || CONTENT.privacy;
  return (
    <div className="pb-24 pt-3 px-4 max-w-[720px] mx-auto">
      <div className="flex items-center gap-2 mb-4">
        <button data-testid="legal-back" onClick={() => nav(-1)} className="w-9 h-9 rounded-full grid place-items-center bg-white/5">
          <CaretLeft weight="bold" size={18} className="text-white" />
        </button>
        <div>
          <h1 data-testid={`legal-title-${doc}`} className="font-display text-2xl font-black text-white">{meta.title}</h1>
          <p className="text-white/40 text-[11px]">{meta.updated}</p>
        </div>
      </div>

      <article className="rounded-3xl bg-[#121217] border border-white/[0.06] p-5 space-y-5">
        {meta.body.map((s, i) => (
          <section key={i}>
            <h2 className="text-white font-black text-base mb-1">{s.h}</h2>
            <p className="text-white/70 text-sm leading-relaxed">{s.p}</p>
          </section>
        ))}
      </article>
    </div>
  );
}
