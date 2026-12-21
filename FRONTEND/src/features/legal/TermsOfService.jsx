import { Link } from "react-router-dom";
import LegalLayout, {
  LegalList,
  LegalSection,
} from "../../components/LegalLayout.jsx";

const LAST_UPDATED = "December 21, 2026";
const APP_URL = "https://devpilot-ai-gamma.vercel.app/";
const SUPPORT_EMAIL = "omsalunkhe1441@gmail.com";
const OPERATOR_NAME = "Independently operated project by Om Salunkhe";

const SECTIONS = [
  { id: "acceptance", title: "1. Acceptance of Terms" },
  { id: "accounts", title: "2. Account Registration & Responsibility" },
  { id: "acceptable-use", title: "3. Acceptable Use" },
  { id: "content-ownership", title: "4. Uploaded Documents & Ownership" },
  { id: "ai-disclaimers", title: "5. AI-Generated Response Disclaimers" },
  { id: "prohibited", title: "6. Prohibited Activities & Misuse" },
  { id: "third-party", title: "7. Third-Party Services & Dependencies" },
  { id: "availability", title: "8. Service Availability & Interruptions" },
  { id: "ip", title: "9. Intellectual Property" },
  { id: "termination", title: "10. Account Suspension & Termination" },
  { id: "liability", title: "11. Limitation of Liability" },
  { id: "changes", title: "12. Changes to These Terms" },
  { id: "contact", title: "13. Contact Information" },
];

function TermsOfService() {
  return (
    <LegalLayout
      title="Terms of Service"
      subtitle="The rules and responsibilities that apply when you access or use DevPilot AI."
      lastUpdated={LAST_UPDATED}
      sections={SECTIONS}
    >
      <LegalSection id="acceptance" number="1" title="Acceptance of Terms">
        <p>
          By accessing or using DevPilot AI at{" "}
          <a
            href={APP_URL}
            className="font-medium text-[#4F46E5] underline-offset-4 hover:underline dark:text-[#818CF8]"
          >
            {APP_URL}
          </a>
          , you agree to be bound by these Terms of Service and our{" "}
          <Link
            to="/privacy-policy"
            className="font-medium text-[#4F46E5] underline-offset-4 hover:underline dark:text-[#818CF8]"
          >
            Privacy Policy
          </Link>
          . If you do not agree with these terms, please do not use the service.
        </p>
      </LegalSection>

      <LegalSection
        id="accounts"
        number="2"
        title="Account Registration & Responsibility"
      >
        <p>
          To use DevPilot AI workspaces, document indexing, and chat features,
          you must create an account using a valid email address and password or
          sign in with Google.
        </p>
        <LegalList
          items={[
            "You are responsible for providing accurate registration details and verifying your email address where required.",
            "You are responsible for safeguarding your password, email account, and Google account credentials used to access DevPilot AI.",
            "You are responsible for all activity occurring under your account. Notify us promptly if you suspect unauthorized access.",
            "Do not share accounts or attempt to bypass authentication, session revocation, or rate-limiting protections.",
          ]}
        />
      </LegalSection>

      <LegalSection id="acceptable-use" number="3" title="Acceptable Use">
        <p>
          DevPilot AI is intended to help users organize technical or
          informational PDF documents, index them into private workspaces, and
          query them using AI-assisted retrieval and chat. You agree to use the
          service only for lawful purposes and in accordance with these terms,
          applicable laws, and the terms of connected third-party services.
        </p>
      </LegalSection>

      <LegalSection
        id="content-ownership"
        number="4"
        title="Uploaded Documents & Ownership"
      >
        <p>
          You retain all ownership rights to the PDF documents, text, questions,
          and other content you upload or submit to DevPilot AI (&ldquo;User
          Content&rdquo;). DevPilot AI does not claim ownership over your User
          Content.
        </p>
        <p>
          By uploading documents or submitting prompts, you grant DevPilot AI a
          limited, non-exclusive license to process, extract text from, index,
          embed, store, transmit to configured AI/vector providers, and display
          your User Content solely as needed to operate and provide the service
          to you.
        </p>
        <p>You confirm that:</p>
        <LegalList
          items={[
            "You have the necessary rights, permissions, or licenses to upload and process the documents you submit.",
            "Your User Content does not infringe third-party intellectual property, privacy, or confidentiality obligations.",
            "You are solely responsible for deciding whether to upload confidential, proprietary, or regulated data.",
          ]}
        />
      </LegalSection>

      <LegalSection
        id="ai-disclaimers"
        number="5"
        title="AI-Generated Response Disclaimers"
      >
        <p>
          DevPilot AI uses large language models and semantic retrieval to
          generate responses and source citations based on your indexed
          documents. AI-generated outputs have inherent limitations:
        </p>
        <LegalList
          items={[
            "Responses may contain inaccuracies, omissions, outdated interpretations, or fabricated statements (hallucinations).",
            "Source citations and page references are generated automatically and should be verified against your original source documents.",
            "AI outputs do not constitute legal, medical, financial, security, or other professional advice.",
            "You are solely responsible for reviewing and verifying any AI output before relying on it for engineering, business, academic, or personal decisions.",
          ]}
        />
      </LegalSection>

      <LegalSection
        id="prohibited"
        number="6"
        title="Prohibited Activities & Misuse"
      >
        <p>You agree not to:</p>
        <LegalList
          items={[
            "Upload unlawful, harmful, infringing, defamatory, or malicious content (including malware or files designed to disrupt PDF parsing).",
            "Attempt to access another user's account, workspaces, documents, vectors, or chat history without authorization.",
            "Probe, exploit, overwhelm, reverse engineer, or bypass rate limits, authentication checks, or security controls.",
            "Use automated scripts or abusive scraping to generate excessive load, AI API consumption, or storage usage.",
            "Use DevPilot AI in violation of applicable third-party AI provider or Google policies.",
          ]}
        />
      </LegalSection>

      <LegalSection
        id="third-party"
        number="7"
        title="Third-Party Services & Dependencies"
      >
        <p>
          DevPilot AI integrates with third-party platforms and APIs, including
          MongoDB, Pinecone, Groq, Google Gemini (where configured), Google
          OAuth / Identity Services, Redis, SMTP email services, Vercel, and
          Render. Your use of features powered by those providers may be subject
          to their respective terms, service quotas, and availability. DevPilot
          AI is not responsible for outages, policy changes, or errors
          originating from third-party providers.
        </p>
      </LegalSection>

      <LegalSection
        id="availability"
        number="8"
        title="Service Availability & Interruptions"
      >
        <p>
          DevPilot AI is provided on an &ldquo;as is&rdquo; and &ldquo;as
          available&rdquo; basis. We do not guarantee uninterrupted, error-free,
          or continuously available access. The service may experience scheduled
          maintenance, cold starts or sleep intervals on hosting infrastructure,
          background job delays, rate limiting, updates, or temporary downtime.
          We may modify, pause, or discontinue features when reasonably
          necessary.
        </p>
      </LegalSection>

      <LegalSection id="ip" number="9" title="Intellectual Property">
        <p>
          Except for your User Content and third-party libraries or brand marks,
          the DevPilot AI application, including its user interface, source
          code, layout, branding, and visual design, is owned by or licensed to
          the DevPilot AI operator and is protected by applicable intellectual
          property laws. Nothing in these terms transfers ownership of the
          platform or its underlying technology to you.
        </p>
      </LegalSection>

      <LegalSection
        id="termination"
        number="10"
        title="Account Suspension & Termination"
      >
        <p>
          You may stop using DevPilot AI at any time and may delete your
          workspaces from within the application. To request full account
          deletion, contact us using the contact details below.
        </p>
        <p>
          We may suspend or terminate access to your account if you violate
          these terms, engage in abusive or unlawful activity, threaten the
          security or stability of the service, or if required by law or
          third-party provider policies. Where reasonable, we will attempt to
          notify you using your registered email address.
        </p>
      </LegalSection>

      <LegalSection id="liability" number="11" title="Limitation of Liability">
        <p>
          To the maximum extent permitted by applicable law, DevPilot AI and its
          operator will not be liable for any indirect, incidental, special,
          consequential, or punitive damages, or for any loss of data, profits,
          revenue, or business opportunities arising out of or related to your
          use of (or inability to use) the service, including reliance on
          AI-generated answers or third-party service interruptions.
        </p>
        <p>
          Where liability cannot be fully excluded under applicable law, it is
          limited to the amount you paid (if any) to use DevPilot AI during the
          twelve (12) months preceding the event giving rise to the claim.
        </p>
      </LegalSection>

      <LegalSection id="changes" number="12" title="Changes to These Terms">
        <p>
          We may update these Terms of Service from time to time to reflect
          product updates, operational requirements, or legal developments. When
          changes are made, the &ldquo;Last updated&rdquo; date at the top of
          this page will be updated. Continuing to use DevPilot AI after updated
          terms take effect means you accept the revised terms.
        </p>
      </LegalSection>

      <LegalSection id="contact" number="13" title="Contact Information">
        <p>
          If you have questions about these Terms of Service, please reach out
          using:
        </p>
        <div className="rounded-xl border border-line bg-subtle/60 p-4 text-sm leading-6">
          <p className="font-semibold text-ink">DevPilot AI</p>
          <p className="mt-1">
            Operator / Legal Entity:{" "}
            <span className="font-medium text-ink">{OPERATOR_NAME}</span>
          </p>
          <p className="mt-1">
            Official Support Email:{" "}
            <a
              href={`mailto:${SUPPORT_EMAIL}`}
              className="font-medium text-[#4F46E5] underline-offset-4 hover:underline dark:text-[#818CF8]"
            >
              {SUPPORT_EMAIL}
            </a>
          </p>
          <p className="mt-1 text-ink-secondary">
            Website:{" "}
            <a
              href={APP_URL}
              className="font-medium text-[#4F46E5] underline-offset-4 hover:underline dark:text-[#818CF8]"
            >
              {APP_URL}
            </a>
          </p>
        </div>
        <p className="pt-1 text-xs text-ink-muted">
          See also our{" "}
          <Link
            to="/privacy-policy"
            className="font-medium text-[#4F46E5] underline-offset-4 hover:underline dark:text-[#818CF8]"
          >
            Privacy Policy
          </Link>
          .
        </p>
      </LegalSection>
    </LegalLayout>
  );
}

export default TermsOfService;
