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
  { id: "overview", title: "1. Overview" },
  { id: "information-collected", title: "2. Information We Collect" },
  { id: "google-auth", title: "3. Google Authentication & User Data" },
  { id: "how-we-use", title: "4. How We Use Information" },
  { id: "third-party-services", title: "5. Third-Party Services" },
  { id: "storage-security", title: "6. Data Storage & Security" },
  { id: "retention-deletion", title: "7. Data Retention & Deletion" },
  { id: "cookies", title: "8. Cookies & Session Tokens" },
  { id: "user-rights", title: "9. Your Rights & Choices" },
  { id: "changes", title: "10. Changes to This Policy" },
  { id: "contact", title: "11. Contact Information" },
];

function PrivacyPolicy() {
  return (
    <LegalLayout
      title="Privacy Policy"
      subtitle="How DevPilot AI collects, uses, stores, and shares information when you use our document intelligence and RAG workspace application."
      lastUpdated={LAST_UPDATED}
      sections={SECTIONS}
    >
      <LegalSection id="overview" number="1" title="Overview">
        <p>
          DevPilot AI (accessible at{" "}
          <a
            href={APP_URL}
            className="font-medium text-[#4F46E5] underline-offset-4 hover:underline dark:text-[#818CF8]"
          >
            {APP_URL}
          </a>
          ) is an AI-powered document intelligence and retrieval-augmented
          generation (RAG) web application that allows users to organize
          workspaces, upload PDF documents, index document content, and ask
          questions backed by source citations.
        </p>
        <p>
          By creating an account or using DevPilot AI, you agree to the
          collection and handling of information described in this Privacy
          Policy.
        </p>
      </LegalSection>

      <LegalSection
        id="information-collected"
        number="2"
        title="Information We Collect"
      >
        <p>
          Depending on how you use DevPilot AI, we collect and store the
          following categories of information:
        </p>
        <LegalList
          items={[
            <>
              <strong className="text-ink">Account identity data:</strong> your
              username (or display name) and email address.
            </>,
            <>
              <strong className="text-ink">Authentication information:</strong>{" "}
              for email/password accounts, a bcrypt-hashed password (never
              plaintext), email verification status, hashed email-verification
              and password-reset tokens (with expiration times), authentication
              provider type (<code className="text-xs">local</code> or{" "}
              <code className="text-xs">google</code>), and a session token
              version counter. For Google Sign-In, your Google account subject
              identifier (<code className="text-xs">googleId</code>).
            </>,
            <>
              <strong className="text-ink">
                Uploaded PDF documents and extracted text:
              </strong>{" "}
              when you upload a PDF, the file is processed in server memory to
              extract full text and per-page text. Extracted text and page
              contents are stored in our database and split into chunks to
              generate vector embeddings for search and question answering.
              DevPilot AI does not permanently save the raw uploaded PDF file to
              disk or object storage as part of standard application behavior.
            </>,
            <>
              <strong className="text-ink">
                Chat messages and conversation history:
              </strong>{" "}
              questions you submit, AI-generated responses, chat titles,
              automatically generated rolling conversation summaries, timestamps,
              and source citation snippets linking answers back to document
              sections.
            </>,
            <>
              <strong className="text-ink">
                Workspace and document metadata:
              </strong>{" "}
              workspace names and descriptions, document file names, file sizes,
              MIME types, page counts, ownership references, and background
              indexing status or sanitized processing error messages.
            </>,
            <>
              <strong className="text-ink">
                Usage and technical information:
              </strong>{" "}
              token usage records (input/output tokens, estimated cost metadata,
              model identifiers, workspace references, and timestamps), active
              session revocation entries, and short-lived request rate-limiting
              counters (which may use IP address or authenticated user ID to
              prevent abuse).
            </>,
          ]}
        />
      </LegalSection>

      <LegalSection
        id="google-auth"
        number="3"
        title="Google Authentication & Google User Data"
      >
        <p>
          DevPilot AI offers optional sign-in through{" "}
          <strong className="text-ink">Sign in with Google</strong> using Google
          Identity Services. When you choose this option, Google provides an ID
          token that our backend verifies against our configured Google OAuth
          Client ID.
        </p>
        <p>
          <strong className="text-ink">Google account data we receive:</strong>
        </p>
        <LegalList
          items={[
            <>
              Your unique Google account subject ID (
              <code className="text-xs">sub</code>), stored to identify your
              account on future sign-ins.
            </>,
            <>
              Your Google email address and email verification flag (
              <code className="text-xs">email_verified</code>). Only verified
              Google email addresses are accepted.
            </>,
            <>
              Your Google display name (<code className="text-xs">name</code>),
              used to populate your DevPilot AI username if a new account is
              created.
            </>,
            <>
              Your Google Workspace hosted domain (
              <code className="text-xs">hd</code>) claim may appear in the
              verified token payload during authentication checks.
            </>,
          ]}
        />
        <p>
          <strong className="text-ink">Limited scope and purpose:</strong> We do
          not request access to your Gmail messages, Google Drive files, Google
          Contacts, Google Calendar, or other sensitive or restricted Google
          APIs. Google account information is used strictly for authenticating
          you, creating or linking your DevPilot AI account (with explicit user
          confirmation when linking an unverified local account), and displaying
          your name inside the app.
        </p>
        <p>
          <strong className="text-ink">No sale or advertising use:</strong>{" "}
          DevPilot AI does not sell Google user data, does not use Google user
          data for targeted advertising, and does not transfer Google user data
          to third parties except as necessary to operate, host, and secure the
          service (such as MongoDB for account storage and Render for backend
          hosting) or when required by law. Our intended handling of Google user
          data aligns with the principles of the{" "}
          <a
            href="https://developers.google.com/terms/api-services-user-data-policy"
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-[#4F46E5] underline-offset-4 hover:underline dark:text-[#818CF8]"
          >
            Google API Services User Data Policy
          </a>
          , including its Limited Use principles.
        </p>
      </LegalSection>

      <LegalSection id="how-we-use" number="4" title="How We Use Information">
        <p>We use the information described above to:</p>
        <LegalList
          items={[
            "Authenticate users, maintain active sessions, link Google accounts when requested, and send account-verification or password-reset emails.",
            "Process uploaded PDF files, extract page text, generate embeddings, and index chunks for semantic retrieval.",
            "Retrieve relevant document excerpts and generate AI responses with source citations and suggested follow-up questions.",
            "Store and display your workspace list, document status, chat history, conversation summaries, and exported transcripts.",
            "Track token usage and cost estimates within your Usage dashboard.",
            "Enforce workspace ownership isolation, apply rate limits, coordinate background indexing/cleanup jobs, and prevent misuse or unauthorized access.",
          ]}
        />
      </LegalSection>

      <LegalSection
        id="third-party-services"
        number="5"
        title="Third-Party Services & Infrastructure"
      >
        <p>
          DevPilot AI relies on third-party infrastructure and AI providers to
          operate. When you use related features, relevant data is processed by
          those providers under their own terms and privacy policies:
        </p>
        <LegalList
          items={[
            <>
              <strong className="text-ink">MongoDB:</strong> stores application
              data including user accounts, workspaces, extracted document text
              and pages, chats, messages, usage records, and background cleanup
              records.
            </>,
            <>
              <strong className="text-ink">Pinecone:</strong> stores vector
              embeddings and associated retrieval metadata for indexed document
              chunks, scoped by workspace and document identifiers.
            </>,
            <>
              <strong className="text-ink">Groq:</strong> processes retrieved
              document excerpts, conversation context/history, and user prompts
              to generate AI answers, conversation titles/summaries, and
              suggested questions when configured.
            </>,
            <>
              <strong className="text-ink">Google Gemini:</strong> where
              configured, processes document chunk text and user queries to
              generate vector embeddings or AI outputs.
            </>,
            <>
              <strong className="text-ink">Google OAuth / Identity Services:</strong>{" "}
              handles optional Google Sign-In and ID token issuance/verification.
            </>,
            <>
              <strong className="text-ink">Redis &amp; BullMQ:</strong> supports
              JWT session revocation, token-version caching, rate limiting,
              concurrency locks, and background job queues for document
              indexing and chat summarization.
            </>,
            <>
              <strong className="text-ink">SMTP Email Provider:</strong> delivers
              account verification and password-reset emails when configured.
            </>,
            <>
              <strong className="text-ink">Vercel &amp; Render:</strong> host
              the DevPilot AI frontend (Vercel) and backend API and background
              worker processes (Render), and may process standard network and
              operational logs such as IP addresses and HTTP request metadata.
            </>,
          ]}
        />
        <p>
          Please avoid uploading documents containing highly sensitive personal,
          regulated, or confidential information (such as government IDs,
          medical records, or financial account credentials) unless you have
          verified that these third-party services meet your requirements.
        </p>
      </LegalSection>

      <LegalSection
        id="storage-security"
        number="6"
        title="Data Storage & Security"
      >
        <p>
          We apply practical technical safeguards designed to protect user data
          during normal operation, including:
        </p>
        <LegalList
          items={[
            "Password hashing using bcrypt before storage.",
            "SHA-256 hashing of email verification and password-reset tokens with expiration windows.",
            "HTTP-only JWT session cookies with Secure and SameSite settings in production, plus Redis-backed token revocation and token-version invalidation on logout or password reset.",
            "Authenticated ownership checks across workspace, document, chat, preview, export, and usage endpoints.",
            "HTTPS transport between production frontend and backend services, basic HTTP security headers, HTML escaping in transactional emails, and request rate limiting.",
          ]}
        />
        <p>
          No online service or transmission over the internet can be guaranteed
          to be completely secure. DevPilot AI does not claim independent
          security certifications (such as SOC 2 or ISO 27001), end-to-end
          encryption of stored documents or AI prompts, or compliance
          attestations for regulated frameworks (such as HIPAA).
        </p>
      </LegalSection>

      <LegalSection
        id="retention-deletion"
        number="7"
        title="Data Retention & Deletion"
      >
        <LegalList
          items={[
            <>
              <strong className="text-ink">Account data:</strong> retained while
              your account remains active so you can sign in and access your
              workspaces.
            </>,
            <>
              <strong className="text-ink">Workspaces, documents &amp; chats:</strong>{" "}
              when you delete a workspace, DevPilot AI removes its associated
              MongoDB document records, chats, messages, pending background
              indexing jobs, and corresponding Pinecone vector embeddings. If a
              vector-cleanup operation fails transiently, a durable retry queue
              continues attempting deletion until confirmed.
            </>,
            <>
              <strong className="text-ink">Historical usage records:</strong>{" "}
              aggregated token-usage records associated with a deleted workspace
              are currently retained for historical usage reporting and displayed
              as &ldquo;Deleted workspace&rdquo;.
            </>,
            <>
              <strong className="text-ink">Individual documents &amp; chats:</strong>{" "}
              you can delete individual chats or documents from within the app.
            </>,
            <>
              <strong className="text-ink">Requesting account deletion:</strong>{" "}
              self-service full account deletion is not currently built into the
              interface. To request deletion of your account and associated
              data, please email{" "}
              <a
                href={`mailto:${SUPPORT_EMAIL}`}
                className="font-medium text-[#4F46E5] underline-offset-4 hover:underline dark:text-[#818CF8]"
              >
                {SUPPORT_EMAIL}
              </a>{" "}
              from your registered email address.
            </>,
            <>
              <strong className="text-ink">Backups and provider logs:</strong>{" "}
              we cannot guarantee immediate removal of deleted information from
              automated database backups, infrastructure snapshots, or
              third-party operational logs maintained by our hosting and AI
              service providers.
            </>,
          ]}
        />
      </LegalSection>

      <LegalSection id="cookies" number="8" title="Cookies & Session Tokens">
        <p>
          DevPilot AI uses an essential HTTP-only authentication cookie named{" "}
          <code className="text-xs">token</code> to keep you signed in across
          requests (valid for up to 7 days, or until you log out or reset your
          password). In production, this cookie is configured with{" "}
          <code className="text-xs">HttpOnly</code>,{" "}
          <code className="text-xs">Secure</code>, and{" "}
          <code className="text-xs">SameSite=None</code> to support cross-origin
          communication between our Vercel frontend and Render backend.
        </p>
        <p>
          We do not use third-party advertising cookies or marketing tracking
          pixels. Theme preference (light or dark mode) may be stored locally in
          your browser&apos;s <code className="text-xs">localStorage</code>.
        </p>
      </LegalSection>

      <LegalSection id="user-rights" number="9" title="Your Rights & Choices">
        <p>Depending on your location, you may have the right to:</p>
        <LegalList
          items={[
            "Access or view the account, workspace, document, chat, and usage information associated with your account.",
            "Update your workspace and chat names, or export your chat conversations in Markdown, TXT, or PDF format.",
            "Delete individual documents, chats, or entire workspaces directly within DevPilot AI.",
            "Request correction or deletion of your account data by contacting us using the contact details below.",
            "Revoke DevPilot AI's access to your Google account at any time through your Google Account security settings.",
          ]}
        />
      </LegalSection>

      <LegalSection id="changes" number="10" title="Changes to This Policy">
        <p>
          We may update this Privacy Policy as DevPilot AI evolves or as our
          third-party infrastructure changes. When we do, we will revise the
          &ldquo;Last updated&rdquo; date at the top of this page. Continued use
          of DevPilot AI after updates take effect indicates acceptance of the
          updated policy.
        </p>
      </LegalSection>

      <LegalSection id="contact" number="11" title="Contact Information">
        <p>
          If you have questions about this Privacy Policy, how your data is
          handled, or would like to submit a deletion request, please contact:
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
            to="/terms"
            className="font-medium text-[#4F46E5] underline-offset-4 hover:underline dark:text-[#818CF8]"
          >
            Terms of Service
          </Link>
          .
        </p>
      </LegalSection>
    </LegalLayout>
  );
}

export default PrivacyPolicy;
