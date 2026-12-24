// =============================================================================
// ONBOARDING — 3 quick steps.
//   1) Welcome
//   2) Profile (school + class — optional)
//   3) Investing style
// =============================================================================

import { getState, setState, completeOnboarding } from "../state.js";
import { updateProfile } from "../auth/accounts.js";
import { navigate } from "../router.js";
import { toast } from "../components/toast.js";
import { logEvent } from "../features/telemetry.js";
import { heardConfig, openHeardPopup } from "../components/heardPopup.js";
import { mountThemedSelect } from "../components/themedSelect.js";
import { formatRupees } from "../money.js";
import { icon as lineIcon } from "../components/icons.js";
import { takeWanted } from "../features/wantedPage.js";

// What this account starts with ("₹1,00,000" unless the server set another
// amount for it): portfolios.starting_cash_paise, loaded with the portfolio.
function startCashText() {
  const paise = Number(getState()?.portfolio?.startingCashPaise);
  return formatRupees(paise > 0 ? paise : 1_00_00_000);
}

// "How did you hear about us?" is saved to profiles.heard_from before
// moving past this step. The analytics event remains a secondary signal.
const HEARD_FROM = [
  ["chatgpt", "ChatGPT"], ["google", "Google search"], ["other_ai", "Gemini, Perplexity or another AI"],
  ["instagram", "Instagram"], ["youtube", "YouTube"], ["friend", "A friend or classmate"],
  ["school", "School or a teacher"], ["other", "Somewhere else"],
];
let heardLogged = "";
// true once heard_config() says this account gets the one-tap card
// (heard_settings.popup_mode: admin_only = is_admin() accounts, live = all).
// Until then, and for everyone else, the old dropdown stays.
let heardCard = false;

let step = 0;
let form = {
  age: 16,
  school: "",
  classCode: "",
  riskProfile: null,
  heardFrom: "",
};

const STEPS = [
  { id: "welcome", label: "Welcome" },
  { id: "profile", label: "Profile" },
  { id: "style",   label: "Style" },
];

export function renderOnboarding(main) {
  step = 0;
  const s = getState();
  if (s.user.age) form.age = s.user.age;
  if (s.user.school) form.school = s.user.school;
  if (s.user.classCode) form.classCode = s.user.classCode;
  if (s.user.riskProfile) form.riskProfile = s.user.riskProfile;
  form.heardFrom = s.user.heardFrom || "";
  heardLogged = "";
  heardCard = false;
  render(main);
  heardConfig().then((cfg) => {
    if (!cfg.popup || heardCard) return;
    heardCard = true;
    if (step === 1 && main.isConnected && main.querySelector("#f-heard")) {
      // Keep whatever was typed before the dropdown goes away.
      const n = parseInt(main.querySelector("#f-age")?.value, 10);
      if (n) form.age = n;
      form.school = main.querySelector("#f-school")?.value ?? form.school;
      form.classCode = main.querySelector("#f-class")?.value ?? form.classCode;
      render(main);
    }
  });
}

function render(main) {
  main.innerHTML = `
    <div class="onboard-wrap">
      <div class="onboard-steps">
        ${STEPS.map((s, i) => `
          <div class="onboard-step ${i === step ? "active" : i < step ? "done" : ""}">
            <div class="dot">${i < step ? "✓" : i + 1}</div>
            <div class="label">${s.label}</div>
          </div>
        `).join("")}
      </div>

      <div class="card" style="padding: var(--sp-6);">
        ${renderStep(step)}
      </div>
    </div>
  `;

  attachStepListeners(main);
}

function renderStep(s) {
  switch (s) {
    case 0: return `
      <div style="text-align: center;">
        <div style="font-size: 48px; margin-bottom: var(--sp-3);">${lineIcon("markets", { size: 48 })}</div>
        <h2 style="font-size: var(--text-2xl); margin-bottom: var(--sp-2);">Welcome to StockSaathi</h2>
        <p class="muted" style="max-width: 400px; margin: 0 auto var(--sp-5); line-height: 1.6;">
          You start with <strong style="color: var(--text-strong);">${startCashText()} of virtual money</strong> to invest in real Indian stocks, ETFs and mutual funds. An AI coach reflects on every trade — never tells you what to buy.
        </p>
        <div style="max-width: 460px; margin: 0 auto var(--sp-5); padding: var(--sp-3) var(--sp-4); border: 1px solid var(--border); border-radius: var(--r-md); background: var(--bg-soft); text-align: left; font-size: var(--text-xs); line-height: 1.6; color: var(--text-muted);">
          <strong style="color: var(--text-strong);">Quick heads-up:</strong> StockSaathi is an
          <strong>educational paper-trading simulator</strong>. You are <em>not</em> buying real
          shares, and StockSaathi is not a SEBI-registered broker or investment adviser. Nothing
          here is investment advice. The prices are real; your money is not.
        </div>
        <button class="btn btn-primary btn-lg" data-next>Got it, get started →</button>
      </div>
    `;
    case 1: return `
      <h2 style="margin-bottom: var(--sp-4);">A bit about you</h2>
      <div class="flex-col gap-4">
        <div>
          <label class="label" for="f-age">Age</label>
          <input class="input" id="f-age" type="number" min="13" max="100" value="${form.age}" />
        </div>
        <div>
          <label class="label" for="f-school">School / college (optional)</label>
          <input class="input" id="f-school" placeholder="e.g. DPS R.K. Puram" value="${escapeAttr(form.school)}" />
        </div>
        <div>
          <label class="label" for="f-class">Class / batch code (optional)</label>
          <input class="input" id="f-class" placeholder="e.g. 12-Science or FINED-A" value="${escapeAttr(form.classCode)}" />
          <div class="dim text-xs" style="margin-top: 4px;">Useful if your teacher groups your class together for challenges.</div>
        </div>
        ${heardCard ? "" : `<div>
          <label class="label" for="f-heard">How did you hear about StockSaathi? (optional)</label>
          <div class="input" id="f-heard" aria-label="How did you hear about StockSaathi?"></div>
        </div>`}
      </div>
      <div class="flex gap-2 wrap justify-between" style="margin-top: var(--sp-5);">
        <button class="btn btn-outline" data-back>Back</button>
        <button class="btn btn-primary" data-next>Continue</button>
      </div>
    `;
    case 2: return `
      <h2 style="margin-bottom: var(--sp-2);">What's your style?</h2>
      <p class="muted text-md" style="margin-bottom: var(--sp-5); line-height: 1.6;">
        This tunes the coach's tone. You can buy or sell anything regardless.
      </p>

      <div class="risk-cards">
        <button type="button" class="risk-card ${form.riskProfile === "cautious" ? "selected" : ""}" data-risk="cautious">
          <div class="risk-icon">${lineIcon("shield", { size: 28 })}</div>
          <div class="risk-title">Cautious</div>
          <div class="risk-desc">Index funds and blue-chips. Understand the basics safely.</div>
        </button>
        <button type="button" class="risk-card ${form.riskProfile === "balanced" ? "selected" : ""}" data-risk="balanced">
          <div class="risk-icon">${lineIcon("scale", { size: 28 })}</div>
          <div class="risk-title">Balanced</div>
          <div class="risk-desc">Large-caps plus a few growth names. Moderate volatility.</div>
        </button>
        <button type="button" class="risk-card ${form.riskProfile === "bold" ? "selected" : ""}" data-risk="bold">
          <div class="risk-icon">${lineIcon("markets", { size: 28 })}</div>
          <div class="risk-title">Bold</div>
          <div class="risk-desc">New-age, high-beta. Bigger swings — I want to feel them.</div>
        </button>
      </div>

      <div class="flex gap-2 wrap justify-between" style="margin-top: var(--sp-5);">
        <button class="btn btn-outline" data-back>Back</button>
        <button class="btn btn-primary" data-finish ${form.riskProfile ? "" : "disabled"}>Open my portfolio →</button>
      </div>
    `;
  }
}

function attachStepListeners(main) {
  const heardHost = main.querySelector("#f-heard");
  if (heardHost) mountThemedSelect(heardHost, {
    value: form.heardFrom || "",
    title: "How did you hear about StockSaathi?",
    options: [{ value: "", label: "Choose one" }, ...HEARD_FROM.map(([v, l]) => ({ value: v, label: l }))],
    onChange: (v) => { form.heardFrom = v; },
  });
  main.querySelector("[data-next]")?.addEventListener("click", async (e) => {
    if (step === 1) {
      // The fields can be gone if the page re-rendered under a second tap
      // (seen live 23 Oct: "reading 'value' of null").
      const age = main.querySelector("#f-age");
      if (!age) return;
      form.age = parseInt(age.value, 10);
      form.school = (main.querySelector("#f-school")?.value || "").trim();
      form.classCode = (main.querySelector("#f-class")?.value || "").trim();
      // The database takes 13 to 120. Above that the save failed later, unseen.
      if (!form.age || form.age < 13 || form.age > 120) { alert("Please enter your age, from 13 to 120."); return; }

      // One-tap card: required, saves through save_heard_from() and logs its
      // own events. Asked once; coming back to this step doesn't ask again.
      if (heardCard) {
        if (!getState().user.heardFrom) {
          const nextButton = e.currentTarget;
          nextButton.disabled = true;
          const res = await openHeardPopup({ variant: "onboarding" });
          nextButton.disabled = false;
          if (!res) return;
          form.heardFrom = res.value;
        }
        step++;
        render(main);
        return;
      }
      form.heardFrom = main.querySelector("#f-heard")?.value || "";

      // This answer is profile data, not merely analytics. Await the write so
      // a transient outage cannot silently lose it while the user advances.
      const previousHeardFrom = getState().user.heardFrom || "";
      if (form.heardFrom !== previousHeardFrom) {
        const nextButton = e.currentTarget;
        nextButton.disabled = true;
        nextButton.textContent = "Saving…";
        try {
          await updateProfile({ heardFrom: form.heardFrom || null });
          setState(s => ({ ...s, user: { ...s.user, heardFrom: form.heardFrom || null } }));
        } catch (err) {
          // One answer about how they found us never holds a student up. It
          // is sent again on its own.
          console.warn("onboarding heard-from save failed:", err?.message || err);
          const value = form.heardFrom || null;
          setTimeout(() => updateProfile({ heardFrom: value }).then(() => setState(s => ({ ...s, user: { ...s.user, heardFrom: value } }))).catch(() => {}), 20000);
        }
      }
      if (form.heardFrom && form.heardFrom !== heardLogged) {
        heardLogged = form.heardFrom;
        logEvent("click", `heard_from:${form.heardFrom}`);
      }
    }
    step++;
    render(main);
  });
  main.querySelector("[data-back]")?.addEventListener("click", () => {
    step = Math.max(0, step - 1);
    render(main);
  });
  main.querySelectorAll("[data-risk]").forEach(btn => {
    btn.addEventListener("click", () => {
      form.riskProfile = btn.dataset.risk;
      render(main);
    });
  });
  main.querySelector("[data-finish]")?.addEventListener("click", (e) => {
    if (!form.riskProfile) { alert("Pick a style."); return; }
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = "Opening portfolio…";
    // completeOnboarding is now synchronous for local state (so the route
    // guard sees onboarded:true right away) and fires the DB write in the
    // background. No race needed — navigation is always safe.
    completeOnboarding({
      age: form.age,
      school: form.school || null,
      classCode: form.classCode || null,
      riskProfile: form.riskProfile,
    });
    toast({ kind: "success", message: `Welcome to StockSaathi. ${startCashText()} ready to deploy.` });
    navigate(takeWanted());
  });
}

function escapeAttr(s) { return String(s ?? "").replace(/"/g, "&quot;").replace(/</g, "&lt;"); }
