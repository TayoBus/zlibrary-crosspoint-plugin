import { BASE_KEY, PLUGIN, SESSION_KEY } from "./constants.js";

/**
 * Z-Library account API: sign-in, session, search, quota.
 * @param {any} ctx shared plugin context (els, api, state, status/log, downloadBook)
 */
export function createApi(ctx) {
  const { els, api, state, setStatus } = ctx;
  async function loadLocalCredentials() {
    try {
      const url = `/plugin?name=${encodeURIComponent(PLUGIN)}&file=credentials.json`;
      const response = await fetch(url, { cache: "no-store", credentials: "same-origin" });
      if (!response.ok) return;
      const config = JSON.parse(await response.text());
      if (typeof config.baseUrl === "string" && config.baseUrl.trim())
        els.baseInput.value = config.baseUrl.trim();
      if (typeof config.email === "string") els.emailInput.value = config.email;
      if (typeof config.password === "string") els.passwordInput.value = config.password;
      setStatus("Loaded credentials.json from the SD card. It contains a plaintext password.");
    } catch (_) {
      setStatus("Could not read credentials.json. Check that it is valid JSON.", true);
    }
  }

  function baseUrl() {
    const raw = els.baseInput.value.trim().replace(/\/+$/, "");
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:") throw new Error("Use an HTTPS service address.");
    if (parsed.username || parsed.password || parsed.search || parsed.hash) {
      throw new Error("Enter only the base address, without credentials or URL parameters.");
    }
    return parsed.origin;
  }

  function readSession() {
    try {
      const session = JSON.parse(sessionStorage.getItem(SESSION_KEY) || "null");
      if (
        session &&
        /^\d+$/.test(String(session.userId)) &&
        typeof session.userKey === "string" &&
        session.userKey
      ) {
        return session;
      }
    } catch (_) {
      /* Ignore damaged tab-local state. */
    }
    return null;
  }

  function cookieHeader(session) {
    return `remix_userid=${encodeURIComponent(session.userId)}; remix_userkey=${encodeURIComponent(session.userKey)}`;
  }

  function parseJson(body, context) {
    try {
      return JSON.parse(body);
    } catch (_) {
      throw new Error(`${context}: the service returned a non-JSON response.`);
    }
  }

  function headerValues(headers, targetName) {
    if (!Array.isArray(headers)) return [];
    return headers
      .filter(
        (pair) => Array.isArray(pair) && String(pair[0]).toLowerCase() === targetName.toLowerCase(),
      )
      .map((pair) => String(pair[1]));
  }

  function sessionFromResponse(data, headers) {
    const user = userFrom(data || {});
    let userId = user.remix_userid || user.id || user.user_id;
    let userKey = user.remix_userkey || user.userKey || user.user_key;
    for (const cookie of headerValues(headers, "set-cookie")) {
      const firstPart = cookie.split(";", 1)[0];
      const separator = firstPart.indexOf("=");
      if (separator < 0) continue;
      const name = firstPart.slice(0, separator).trim().toLowerCase();
      const value = decodeURIComponent(firstPart.slice(separator + 1).trim());
      if (name === "remix_userid") userId = userId || value;
      if (name === "remix_userkey") userKey = userKey || value;
    }
    if (userId && userKey) return { userId: String(userId), userKey: String(userKey) };
    return null;
  }

  function apiError(data, fallback) {
    return (
      (data && (data.error || data.message || (data.response && data.response.message))) || fallback
    );
  }

  // Remaining daily downloads from the account profile. Best effort:
  // any failure just hides the line and returns null.
  async function refreshQuota(session) {
    try {
      const data = await relayJson(
        "GET",
        `${session.base}/eapi/user/profile`,
        {
          Accept: "application/json",
          Cookie: cookieHeader(session),
          "User-Agent": "CrossPoint-ZLibrary/0.2",
        },
        undefined,
        "Profile",
      );
      const user = data.user || data.response?.user || {};
      const today = Number(user.downloads_today ?? user.dailyDownloadsCount);
      const limit = Number(user.downloads_limit ?? user.dailyDownloadLimit);
      if (!Number.isFinite(today) || !Number.isFinite(limit) || limit <= 0) {
        els.quotaLabel.hidden = true;
        return null;
      }
      const left = Math.max(0, limit - today);
      els.quotaLabel.textContent = `Downloads today: ${today} of ${limit} (${left} left)${user.isPremium ? " · premium" : ""}.`;
      els.quotaLabel.hidden = false;
      return left;
    } catch (_) {
      els.quotaLabel.hidden = true;
      return null;
    }
  }

  async function relayJson(method, url, headers, body, context) {
    const response = await api.relay(method, url, headers, body);
    if (response.status < 200 || response.status >= 300) {
      throw new Error(
        `${context} failed (HTTP ${response.status}). Check the service address or try again later.`,
      );
    }
    const data = parseJson(response.body, context);
    if (data.success === 0 || data.success === false || data.response?.validationError) {
      throw new Error(apiError(data, `${context} was rejected.`));
    }
    return data;
  }

  function userFrom(data) {
    return data?.user || data?.response?.user || data?.data?.user || data?.response || data;
  }

  async function signIn() {
    const base = baseUrl();
    const email = els.emailInput.value.trim();
    const password = els.passwordInput.value;
    if (!email || !password) throw new Error("Enter your account email and password.");
    localStorage.setItem(BASE_KEY, base);
    setStatus("Signing in…");

    const body = new URLSearchParams({ email, password }).toString();
    const headers = {
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      "X-Requested-With": "XMLHttpRequest",
    };
    let session;
    let loginError;
    // The maintained KOReader plugin uses the website RPC login because the EAPI login
    // has rejected valid accounts on some domains. Capture only the resulting session.
    try {
      const response = await api.relay("POST", `${base}/rpc.php`, headers, body);
      if (response.status >= 300 && response.status < 400) {
        throw new Error(
          `The sign-in address redirected (HTTP ${response.status}). Use the final HTTPS service address and try again.`,
        );
      }
      let data = {};
      if (response.status >= 200 && response.status < 300) {
        try {
          data = JSON.parse(response.body);
        } catch (_) {
          /* Cookie headers may still contain the session. */
        }
      } else {
        throw new Error(`Sign-in failed (HTTP ${response.status}).`);
      }
      if (data.success === 0 || data.success === false || data.response?.validationError) {
        throw new Error(apiError(data, "The service rejected the sign-in."));
      }
      session = sessionFromResponse(data, response.headers);
      if (!session) throw new Error("The sign-in response did not include a usable session.");
    } catch (error) {
      loginError = error;
    }
    if (!session) {
      try {
        const data = await relayJson("POST", `${base}/eapi/user/login`, headers, body, "Sign-in");
        session = sessionFromResponse(data, []);
      } catch (_) {
        throw (
          loginError || new Error("Sign-in failed. Check the service address and account details.")
        );
      }
    }
    if (!session) throw new Error("Sign-in did not return the session fields required by the API.");
    session.base = base;
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    els.passwordInput.value = "";
    setStatus("Signed in for this browser tab. Search for a book to continue.");
    refreshQuota(session);
  }

  async function searchBooks(page = 1) {
    const session = readSession();
    if (!session) throw new Error("Sign in first. The session lasts for this browser tab.");
    const query = els.queryInput.value.trim();
    if (!query) throw new Error("Enter a title, author, or ISBN to search.");
    if (page === 1 || query !== state.lastQuery) state.currentPage = 1;
    else state.currentPage = page;
    state.lastQuery = query;
    localStorage.setItem(BASE_KEY, session.base);
    els.results.replaceChildren();
    setStatus("Searching…");

    const form = new URLSearchParams({
      message: query,
      page: String(state.currentPage),
      limit: "10",
      "extensions[]": "epub",
    });
    if (els.languageInput.value) form.append("languages[]", els.languageInput.value);
    const data = await relayJson(
      "POST",
      `${session.base}/eapi/book/search`,
      {
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        Cookie: cookieHeader(session),
        "User-Agent": "CrossPoint-ZLibrary/0.2",
      },
      form.toString(),
      "Search",
    );

    const books = data.books || data.data?.books || data.response?.books || [];
    if (!Array.isArray(books) || books.length === 0) {
      els.$("previous").disabled = state.currentPage <= 1;
      els.$("next").disabled = true;
      els.pageLabel.textContent = `Page ${state.currentPage}`;
      setStatus("No EPUB els.results found.");
      return;
    }
    els.$("previous").disabled = state.currentPage <= 1;
    els.$("next").disabled = books.length < 10;
    els.pageLabel.textContent = `Page ${state.currentPage}`;
    setStatus(`${books.length} result${books.length === 1 ? "" : "s"}.`);
    for (const book of books) {
      if (!book || !book.id || !book.hash || !book.title) continue;
      const ext = String(book.extension || book.ext || "epub")
        .replace(/^\./, "")
        .toLowerCase();
      if (ext !== "epub") continue;
      const row = document.createElement("article");
      row.className = "zl-result";
      const title = document.createElement("div");
      title.className = "zl-result-title";
      title.textContent = book.title;
      const details = document.createElement("div");
      details.className = "zl-muted";
      details.textContent = [book.author, ext.toUpperCase(), book.filesizeString]
        .filter(Boolean)
        .join(" · ");
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "Download EPUB";
      button.addEventListener("click", () =>
        ctx.downloadBook(book, button).catch((error) => setStatus(error.message, true)),
      );
      const actions = document.createElement("div");
      actions.className = "zl-actions";
      actions.appendChild(button);
      // Book page on the service itself, for reviewing cover, description
      // and edition details before downloading. Prefer a URL from the API
      // response when it stays on the same origin; otherwise build the
      // canonical /book/{id}/{hash} path.
      let pageUrl = null;
      try {
        const candidate = new URL(
          book.href ||
            book.url ||
            `/book/${encodeURIComponent(book.id)}/${encodeURIComponent(book.hash)}`,
          `${session.base}/`,
        );
        if (candidate.origin === new URL(session.base).origin) pageUrl = candidate.href;
      } catch (_) {
        /* no link rather than a wrong one */
      }
      if (pageUrl) {
        const link = document.createElement("a");
        link.href = pageUrl;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = "Open on web ↗";
        actions.appendChild(link);
      }
      row.append(title, details, actions);
      els.results.appendChild(row);
    }
  }
  return {
    loadLocalCredentials,
    readSession,
    refreshQuota,
    relayJson,
    signIn,
    searchBooks,
    cookieHeader,
    apiError,
  };
}
