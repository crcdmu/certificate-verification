export function PrivacyPolicyContent() {
  return (
    <>
      <h1>Privacy Policy</h1>
      <span className="last-updated">Last Updated: June 2026</span>

      <p>
        The Campus Recruitment &amp; Placement Cell (CR&amp;PC) respects your privacy. This policy
        outlines how we handle data within our Certificate Verification Portal.
      </p>

      <h2>1. Hashed-Key Lookup Architecture</h2>
      <p>
        To protect student records against bulk enumeration, this system stores{' '}
        <strong>cryptographically hashed Certificate IDs</strong> rather than plain-text IDs.
        Queried IDs are hashed on the server using PBKDF2-SHA-256 (100,000 iterations) with a
        secret salt to locate matches, and direct public table access is blocked via Row Level
        Security.
      </p>
      <p>
        Candidate details shown on verification (candidate name, programme, issue date, and status)
        are stored in plain text in the database and are returned only when a valid matching
        Certificate ID is queried.
      </p>

      <h2>2. Information Collection &amp; Retention</h2>
      <p>We aim to minimize stored data when you verify a certificate:</p>
      <ul>
        <li>
          <strong>Query Handling &amp; Hosting Request Logs:</strong> Verification API requests
          process submitted Certificate IDs in memory to compute the lookup hash and do not write
          them to the database. However, opening a QR deep link (<code>?id=CRC-...</code>) places
          the Certificate ID in the URL query string, which can be recorded in standard
          hosting/edge HTTP request logs and browser history.
        </li>
        <li>
          <strong>No Tracking Cookies:</strong> We do not use third-party tracking cookies or
          analytics platforms to monitor your behavior.
        </li>
      </ul>

      <h2>3. Security &amp; Anti-Abuse Measures</h2>
      <p>To protect the system against enumeration attacks, we enforce IP-based rate limiting:</p>
      <ul>
        <li>
          Client IP addresses are stored in a PostgreSQL rate-limiting table alongside a request
          counter and window timestamp.
        </li>
        <li>
          This data is used solely to enforce our anti-abuse rate limit (a maximum of 10 requests
          per 60-second window per IP). There are no permanent IP blocks.
        </li>
        <li>
          IP records are not discarded instantly when the 60-second window expires; records older
          than approximately one hour are purged opportunistically only when a later verification
          request arrives.
        </li>
      </ul>
      <h2>4. Third-Party Sharing</h2>
      <p>
        We do not sell, trade, or otherwise transfer any data to outside parties. The verification
        results are provided strictly to the user initiating the query.
      </p>

      <h2>5. Contact Information</h2>
      <p>
        If you have any questions regarding this privacy policy or require official verification
        assistance, please contact the University Placement Cell.
      </p>
    </>
  );
}

export function TermsOfUseContent() {
  return (
    <>
      <h1>Terms of Use</h1>
      <span className="last-updated">Last Updated: June 2026</span>

      <div className="disclaimer-box">
        <p>
          <strong>Important Disclaimer:</strong> This Certificate Verification Portal is an
          independent web application developed and managed by interns of the Campus Recruitment
          &amp; Placement Cell (CR&amp;PC) as temporary verification infrastructure. It is not
          officially hosted, maintained, or directly affiliated with the central administration of
          Dhanamanjuri University.
        </p>
      </div>

      <h2>1. Acceptance of Terms</h2>
      <p>
        By accessing and using this verification portal, you accept and agree to be bound by the
        terms and provision of this agreement. If you do not agree to abide by these terms, please
        do not use this service.
      </p>

      <h2>2. Purpose and Accuracy</h2>
      <p>
        This system is provided exclusively for verifying the authenticity of placement-related
        credentials issued by the CR&amp;PC. While every effort is made to ensure the accuracy of
        the cryptographic ledger, this portal does not serve as a replacement for formal, legally
        binding academic transcripts. For official academic records, users must contact the
        Dhanamanjuri University Examination Cell directly.
      </p>

      <h2>3. Permitted Use</h2>
      <p>You are granted a limited, non-exclusive license to use this portal solely for:</p>
      <ul>
        <li>Background checks by verified recruiters and employers.</li>
        <li>Credential validation by institutional stakeholders.</li>
        <li>Self-verification by Dhanamanjuri University students.</li>
      </ul>

      <h2>4. Prohibited Conduct &amp; Anti-Abuse</h2>
      <p>To protect the integrity of the data, the following activities are strictly prohibited:</p>
      <ul>
        <li>
          Automated querying, data scraping, or the use of bots to extract information.
        </li>
        <li>Certificate ID enumeration attacks (guessing IDs systematically).</li>
        <li>Attempting to bypass the security headers or rate-limiting infrastructure.</li>
      </ul>
      <p>
        <strong>Note:</strong> The system actively enforces rate limiting (10 requests per 60-second
        window per IP). Exceeding this threshold temporarily blocks further verification requests
        with an HTTP 429 response until the 60-second window resets; there are no permanent IP
        blocks.
      </p>

      <h2>5. Limitation of Liability</h2>
      <p>
        Under no circumstances shall the developers or the CR&amp;PC be liable for any direct,
        indirect, incidental, or consequential damages resulting from the use or inability to use
        this verification service or the data provided herein.
      </p>
    </>
  );
}
