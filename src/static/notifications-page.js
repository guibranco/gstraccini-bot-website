/* global markNotificationsRead, locallyReadNotifications, NOTIFICATION_FALLBACK_URLS */
/**
 * Notifications page: "Waiting on you" (pending confirmations) and
 * notifications in View All / Unread / Read tabs, with search and
 * type/repository filters. Opening an unread notification marks it as read.
 *
 * The old "Pending actions" section is gone: the service writes a
 * pending_actions row as a copy of every notification it creates, so it always
 * showed the same items. Pending confirmations are what actually wait on a
 * decision from the user.
 */

const NOTIFICATION_TYPES = new Map([
  [
    "pull_request_ready_to_merge",
    { label: "Ready to merge", icon: "fa-code-merge", tone: "success" },
  ],
  [
    "dependency_problem",
    { label: "Dependency problem", icon: "fa-box-open", tone: "warning" },
  ],
  [
    "integration_error",
    { label: "Integration error", icon: "fa-key", tone: "danger" },
  ],
  [
    "workflow_run_approval",
    { label: "Awaiting approval", icon: "fa-user-check", tone: "info" },
  ],
  [
    "merge_conflict",
    { label: "Merge conflict", icon: "fa-code-compare", tone: "danger" },
  ],
]);

// NOTIFICATION_FALLBACK_URLS, markNotificationsRead and locallyReadNotifications
// are declared in notifications.js, which
// includes/footer.php loads on every page before this script. Classic scripts
// share one global scope, so declaring it again here throws a SyntaxError.

const CONFIRMATION_KINDS = new Map([
  ["version_bump", { label: "Version bump", icon: "fa-tag", tone: "primary" }],
  [
    "infisical_ignore",
    {
      label: ".infisicalignore approval",
      icon: "fa-shield-halved",
      tone: "info",
    },
  ],
  [
    "breaking_change",
    {
      label: "Breaking change",
      icon: "fa-triangle-exclamation",
      tone: "danger",
    },
  ],
]);

const NOTIFICATION_TABS = new Set(["all", "unread", "read"]);

const EMPTY_TAB_STATES = new Map([
  ["all", ["fa-inbox", "No notifications yet."]],
  ["unread", ["fa-inbox", "You're all caught up. No unread notifications."]],
  ["read", ["fa-envelope-open", "No read notifications yet."]],
]);

const inboxState = {
  notifications: [],
  tab: NOTIFICATION_TABS.has(window.location.hash.slice(1))
    ? window.location.hash.slice(1)
    : "all",
};

/**
 * Turns an unknown snake_case value into a readable label.
 * @param {string} value - Raw value.
 * @returns {string} Readable label.
 */
function humanize(value) {
  if (typeof value !== "string" || value === "") {
    return "Other";
  }
  const text = value.replace(/[_-]+/g, " ").trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Returns label, icon and colour for a notification type.
 * @param {string} type - Notification type.
 * @returns {{label: string, icon: string, tone: string}} Display info.
 */
function describeNotificationType(type) {
  return (
    NOTIFICATION_TYPES.get(type) || {
      label: humanize(type),
      icon: "fa-bell",
      tone: "secondary",
    }
  );
}

/**
 * Returns label, icon and colour for a pending confirmation kind.
 * @param {string} kind - Confirmation kind.
 * @returns {{label: string, icon: string, tone: string}} Display info.
 */
function describeConfirmationKind(kind) {
  return (
    CONFIRMATION_KINDS.get(kind) || {
      label: humanize(kind),
      icon: "fa-circle-question",
      tone: "secondary",
    }
  );
}

/**
 * Returns a safe http(s) URL, or null when missing or invalid.
 * @param {unknown} url - URL from the API.
 * @returns {string|null} The URL, or null.
 */
function safeHttpUrl(url) {
  if (typeof url !== "string") {
    return null;
  }
  const trimmed = url.trim();
  return /^https?:\/\/\S+$/i.test(trimmed) ? trimmed : null;
}

/**
 * Parses a "YYYY-MM-DD HH:MM:SS" timestamp from the API.
 * @param {unknown} value - Timestamp.
 * @returns {Date|null} The date, or null when it can't be read.
 */
function parseApiDate(value) {
  if (typeof value !== "string" || value === "") {
    return null;
  }
  const date = new Date(value.replace(" ", "T"));
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Describes how long ago a date was, at day granularity (the API timestamps
 * carry no time zone, so finer precision could be off by a few hours).
 * @param {Date} date - The date.
 * @returns {string} e.g. "Today", "Yesterday", "3 days ago".
 */
function describeAge(date) {
  const startOfDay = (d) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((startOfDay(new Date()) - startOfDay(date)) / 864e5);

  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  if (days < 30) {
    const weeks = Math.floor(days / 7);
    return weeks === 1 ? "1 week ago" : `${weeks} weeks ago`;
  }
  return date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/**
 * Creates an element with a class and optional text.
 * @param {string} tag - Tag name.
 * @param {string} [className] - CSS classes.
 * @param {string} [text] - Text content.
 * @returns {HTMLElement} The element.
 */
function el(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

/**
 * Creates a Font Awesome icon element.
 * @param {string} icon - Icon class, e.g. "fa-bell".
 * @param {string} [extra] - Extra classes.
 * @returns {HTMLElement} The icon.
 */
function iconEl(icon, extra) {
  const i = el("i", `fas ${icon}${extra ? ` ${extra}` : ""}`);
  i.setAttribute("aria-hidden", "true");
  return i;
}

/**
 * Builds the meta line: repository, pull request number and age.
 * @param {object} item - Notification or confirmation.
 * @param {string[]} [extra] - Extra parts appended at the end.
 * @returns {HTMLElement} The meta line.
 */
function buildMeta(item, extra = []) {
  const meta = el("div", "inbox-item-meta");
  const repo = [item.repositoryOwner, item.repositoryName]
    .filter(Boolean)
    .join("/");
  const parts = [];

  if (repo) {
    const repoPart = el("span");
    repoPart.append(iconEl("fa-book-bookmark", "me-1"), repo);
    parts.push(repoPart);
  }
  if (item.pullRequestNumber) {
    const prPart = el("span");
    prPart.append(
      iconEl("fa-code-pull-request", "me-1"),
      `#${item.pullRequestNumber}`
    );
    parts.push(prPart);
  }
  const created = parseApiDate(item.createdAt);
  if (created) {
    const agePart = el("span", "", describeAge(created));
    agePart.title = item.createdAt;
    parts.push(agePart);
  }
  extra.forEach((text) => parts.push(el("span", "", text)));

  parts.forEach((part, index) => {
    if (index > 0) meta.append(el("span", "inbox-dot", "·"));
    meta.append(part);
  });
  return meta;
}

/**
 * The `owner/name` of a notification's repository, or "" for a notification
 * about no repository (e.g. an integration error).
 * @param {object} notification - Notification from the API.
 * @returns {string} The repository, or "".
 */
function repositoryOf(notification) {
  return notification.repositoryOwner && notification.repositoryName
    ? `${notification.repositoryOwner}/${notification.repositoryName}`
    : "";
}

/**
 * The link of a notification: its own http(s) URL, else the page its type
 * leads to (e.g. Integrations for an integration error), else none.
 * @param {object} notification - Notification from the API.
 * @returns {string|null} The link, or null.
 */
function notificationHref(notification) {
  return (
    safeHttpUrl(notification.url) ||
    NOTIFICATION_FALLBACK_URLS.get(notification.type) ||
    null
  );
}

/**
 * Undoes the Markdown escapes the service writes in plain text (`\[`, `\*`, …)
 * and the `&lt;`/`&gt;`/`&amp;` entities, so they show as the characters they stand for.
 * @param {string} text - Escaped text.
 * @returns {string} Plain text.
 */
function unescapeMarkdown(text) {
  return text
    .replace(/\\([\\`*_{}[\]()#+\-.!<>|])/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/**
 * Inline Markdown tokens, tried left to right: an escaped character (kept as
 * text), `code`, [text](url) and **bold**. Every alternative is linear: no
 * two quantifiers can trade characters, so no input makes it backtrack.
 */
const INLINE_MARKDOWN =
  /\\.|`([^`]+)`|\[((?:\\.|[^\]\\])+)\]\(([^\s)]+)\)|\*\*([^*]+)\*\*/g;

/**
 * Builds a link that opens GitHub in a new tab, or plain text when the URL
 * isn't http(s).
 * @param {string} text - Link text, still escaped.
 * @param {string} url - Link destination, possibly with `&amp;`.
 * @returns {HTMLElement|string} The link, or the text.
 */
function buildInlineLink(text, url) {
  const href = safeHttpUrl(url.replace(/&amp;/g, "&"));
  const label = unescapeMarkdown(text);
  if (!href) {
    return label;
  }
  const link = el("a", "", label);
  link.href = href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  return link;
}

/**
 * Appends one line of inline Markdown to a parent. Everything is added as
 * text nodes or built elements, never as HTML, so a message can't inject markup.
 * @param {HTMLElement} parent - Where to append.
 * @param {string} line - The line.
 */
function appendInlineMarkdown(parent, line) {
  let last = 0;

  for (const match of line.matchAll(INLINE_MARKDOWN)) {
    const [token, code, linkText, linkUrl, bold] = match;
    let node;
    if (code !== undefined) {
      node = el("code", "", code);
    } else if (linkText !== undefined) {
      node = buildInlineLink(linkText, linkUrl);
    } else if (bold !== undefined) {
      node = el("strong", "", unescapeMarkdown(bold));
    } else {
      continue; // An escaped character: left to unescapeMarkdown with the text around it.
    }

    if (match.index > last) {
      parent.append(unescapeMarkdown(line.slice(last, match.index)));
    }
    parent.append(node);
    last = match.index + token.length;
  }

  if (last < line.length) {
    parent.append(unescapeMarkdown(line.slice(last)));
  }
}

/**
 * Builds a fenced code block; a ```log block becomes a collapsible "Log excerpt".
 * @param {string} language - The fence's info string.
 * @param {string[]} code - The block's lines.
 * @returns {HTMLElement} The block.
 */
function buildCodeBlock(language, code) {
  const pre = el("pre", "inbox-code");
  pre.append(el("code", "", code.join("\n")));
  if (language !== "log") {
    return pre;
  }
  const details = el("details", "inbox-log");
  details.append(el("summary", "", "Log excerpt"), pre);
  return details;
}

/**
 * Renders the small Markdown subset the service writes in notification
 * messages: paragraphs (single line breaks kept), inline code, bold, links,
 * and fenced code blocks.
 * @param {string} markdown - The message.
 * @returns {HTMLElement} The rendered message.
 */
function renderMessage(markdown) {
  const container = el("div", "inbox-item-text inbox-markdown");
  let paragraph = [];
  let fence = null;

  const flush = () => {
    if (paragraph.length === 0) return;
    const p = el("p");
    paragraph.forEach((line, index) => {
      if (index > 0) p.append(el("br"));
      appendInlineMarkdown(p, line);
    });
    container.append(p);
    paragraph = [];
  };

  for (const line of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    const trimmed = line.trim();

    if (fence) {
      // A run of backticks at least as long as the opening one closes the block.
      if (/^`+$/.test(trimmed) && trimmed.length >= fence.length) {
        container.append(buildCodeBlock(fence.language, fence.code));
        fence = null;
      } else {
        fence.code.push(line);
      }
      continue;
    }

    const opening = /^(`{3,})([\w-]*)$/.exec(trimmed);
    if (opening) {
      flush();
      const [, ticks, language] = opening;
      fence = { length: ticks.length, language, code: [] };
    } else if (trimmed === "") {
      flush();
    } else {
      paragraph.push(line);
    }
  }

  if (fence) {
    container.append(buildCodeBlock(fence.language, fence.code));
  }
  flush();

  return container;
}

/**
 * Wraps item content in a link to GitHub when the item has a URL.
 * @param {HTMLElement[]} children - Item content.
 * @param {string|null} href - Link target.
 * @param {string} ariaLabel - Accessible name.
 * @param {string} [extraClass] - Extra classes for the row, e.g. its read state.
 * @returns {HTMLLIElement} The list item.
 */
function buildRow(children, href, ariaLabel, extraClass = "") {
  const li = el("li");
  const container = href
    ? el("a", `inbox-item inbox-item-link ${extraClass}`.trim())
    : el("div", `inbox-item ${extraClass}`.trim());
  if (href) {
    container.href = href;
    if (!href.startsWith("/")) {
      container.target = "_blank";
      container.rel = "noopener noreferrer";
    }
    container.setAttribute("aria-label", ariaLabel);
  }
  container.append(...children);
  if (href) {
    container.append(
      iconEl(
        href.startsWith("/")
          ? "fa-arrow-right"
          : "fa-arrow-up-right-from-square",
        "inbox-item-external"
      )
    );
  }
  li.append(container);
  return li;
}

/**
 * Builds the round, coloured icon at the start of a row.
 * @param {{icon: string, tone: string}} info - Display info.
 * @returns {HTMLElement} The avatar.
 */
function buildAvatar(info) {
  const avatar = el("span", `inbox-avatar text-bg-${info.tone}`);
  avatar.append(iconEl(info.icon));
  return avatar;
}

/**
 * Builds one notification row.
 * @param {object} notification - Notification from the API.
 * @returns {HTMLLIElement} The row.
 */
function buildNotificationRow(notification) {
  const info = describeNotificationType(notification.type);
  const title =
    typeof notification.title === "string" && notification.title !== ""
      ? notification.title
      : "(untitled)";

  const body = el("div", "inbox-item-body");
  const heading = el("div", "inbox-item-heading");
  heading.append(
    el("span", "inbox-item-title", title),
    el(
      "span",
      `badge rounded-pill text-bg-${info.tone} bg-opacity-75`,
      info.label
    )
  );
  body.append(heading);
  const message =
    typeof notification.message === "string" && notification.message
      ? renderMessage(notification.message)
      : null;
  if (message) {
    body.append(message);
  }
  const readAt = notification.isRead ? parseApiDate(notification.readAt) : null;
  body.append(
    buildMeta(
      notification,
      readAt ? [`Read ${describeAge(readAt).toLowerCase()}`] : []
    )
  );

  const href = notificationHref(notification);
  const ariaLabel = href?.startsWith("/")
    ? `Open notification: ${title}`
    : `Open notification on GitHub: ${title}`;
  const stateClass = notification.isRead
    ? "inbox-item-read"
    : "inbox-item-unread";
  const onOpen = () => openNotification(notification);

  // A message with its own links or a collapsible log can't sit inside a link:
  // the row stays a plain block and only its title links to GitHub.
  if (href && message?.querySelector("a, details")) {
    heading
      .querySelector(".inbox-item-title")
      .replaceWith(buildTitleLink(title, href, ariaLabel, onOpen));
    return buildRow([buildAvatar(info), body], null, ariaLabel, stateClass);
  }

  // Without a link there is nothing to open: an unread one gets a button instead.
  if (!href && !notification.isRead) {
    body.append(buildMarkReadButton(title, onOpen));
  }

  const row = buildRow([buildAvatar(info), body], href, ariaLabel, stateClass);
  if (href) {
    listenForOpen(row.firstElementChild, onOpen);
  }
  return row;
}

/**
 * Builds the title of a row whose message has its own links, as a link.
 * @param {string} title - Notification title.
 * @param {string} href - Link target.
 * @param {string} ariaLabel - Accessible name.
 * @param {Function} onOpen - Called when the link is opened.
 * @returns {HTMLAnchorElement} The link.
 */
function buildTitleLink(title, href, ariaLabel, onOpen) {
  const titleLink = el("a", "inbox-item-title inbox-title-link", title);
  titleLink.href = href;
  if (!href.startsWith("/")) {
    titleLink.target = "_blank";
    titleLink.rel = "noopener noreferrer";
  }
  titleLink.setAttribute("aria-label", ariaLabel);
  listenForOpen(titleLink, onOpen);
  return titleLink;
}

/**
 * Builds the "Mark as read" button for an unread notification without a link.
 * @param {string} title - Notification title.
 * @param {Function} onOpen - Called when the button is clicked.
 * @returns {HTMLButtonElement} The button.
 */
function buildMarkReadButton(title, onOpen) {
  const button = el(
    "button",
    "btn btn-sm btn-outline-secondary inbox-mark-read"
  );
  button.type = "button";
  button.append(iconEl("fa-check", "me-1"), "Mark as read");
  button.setAttribute("aria-label", `Mark as read: ${title}`);
  button.addEventListener("click", onOpen);
  return button;
}

/**
 * Calls back when a link is opened by a click or a middle-click.
 * @param {HTMLAnchorElement} link - The link.
 * @param {Function} onOpen - Callback.
 */
function listenForOpen(link, onOpen) {
  link.addEventListener("click", onOpen);
  link.addEventListener("auxclick", (event) => {
    if (event.button === 1) onOpen();
  });
}

/**
 * Marks an unread notification as read once it is opened: it moves to the
 * Read tab here and leaves the bell popup. A failure puts it back as unread.
 * @param {object} notification - Notification from the API.
 */
function openNotification(notification) {
  if (notification.isRead) {
    return;
  }
  // The "notifications:read" event flips it to read and re-renders the list.
  markNotificationsRead([notification.sequence])
    .then((confirmed) => {
      if (confirmed.includes(notification.sequence)) {
        return;
      }
      notification.isRead = false;
      notification.readAt = null;
      updateNotificationCounts();
      renderNotifications();
    })
    .catch((error) => {
      console.error("Error marking notification as read:", error);
    });
}

/**
 * Moves notifications flagged as read (here or in the bell popup) to the
 * Read tab. Re-renders after the click has followed its link, not while the
 * click is handled.
 * @param {CustomEvent<number[]>} event - The "notifications:read" event.
 */
function onNotificationsRead(event) {
  const sequences = new Set(event.detail);
  const readAt = formatApiDate(new Date());
  let changed = false;
  inboxState.notifications.forEach((n) => {
    if (!n.isRead && sequences.has(n.sequence)) {
      n.isRead = true;
      n.readAt = readAt;
      changed = true;
    }
  });
  if (changed) {
    setTimeout(() => {
      updateNotificationCounts();
      renderNotifications();
    }, 0);
  }
}

/**
 * Formats a date the way the API does ("YYYY-MM-DD HH:MM:SS", local time).
 * @param {Date} date - The date.
 * @returns {string} The timestamp.
 */
function formatApiDate(date) {
  const pad = (n) => String(n).padStart(2, "0");
  const day = [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
  ];
  const time = [date.getHours(), date.getMinutes(), date.getSeconds()].map(pad);
  return `${day.join("-")} ${time.join(":")}`;
}

/**
 * Builds one pending confirmation row.
 * @param {object} confirmation - Pending confirmation from the API.
 * @returns {HTMLLIElement} The row.
 */
function buildConfirmationRow(confirmation) {
  const info = describeConfirmationKind(confirmation.kind);
  const prTitle =
    typeof confirmation.pullRequestTitle === "string" &&
    confirmation.pullRequestTitle !== ""
      ? confirmation.pullRequestTitle
      : `Pull request #${confirmation.pullRequestNumber}`;

  const body = el("div", "inbox-item-body");
  const heading = el("div", "inbox-item-heading");
  heading.append(
    el("span", "inbox-item-title", prTitle),
    el("span", `badge rounded-pill text-bg-${info.tone}`, info.label)
  );
  body.append(heading);

  const extra = [];
  if (confirmation.pullRequestAuthor) {
    extra.push(`by ${confirmation.pullRequestAuthor}`);
  }
  if (confirmation.reminderCount > 0) {
    extra.push(
      confirmation.reminderCount === 1
        ? "Reminded once"
        : `Reminded ${confirmation.reminderCount} times`
    );
  }
  body.append(buildMeta(confirmation, extra));

  return buildRow(
    [buildAvatar(info), body],
    safeHttpUrl(confirmation.url),
    `Open the comment waiting for your choice: ${info.label} on ${prTitle}`
  );
}

/**
 * Shows placeholder rows while a list loads.
 * @param {HTMLElement} list - The list.
 * @param {number} count - Number of rows.
 */
function showSkeleton(list, count) {
  list.setAttribute("aria-busy", "true");
  const rows = [];
  for (let i = 0; i < count; i++) {
    const li = el("li");
    const row = el("div", "inbox-item inbox-skeleton placeholder-glow");
    const body = el("div", "inbox-item-body");
    body.append(
      el("span", "placeholder col-7 d-block mb-2"),
      el("span", "placeholder placeholder-sm col-4 d-block")
    );
    row.append(el("span", "inbox-avatar placeholder"), body);
    li.append(row);
    rows.push(li);
  }
  list.replaceChildren(...rows);
}

/**
 * Shows an empty state in a list.
 * @param {HTMLElement} list - The list.
 * @param {string} icon - Icon class.
 * @param {string} text - Message.
 */
function showEmpty(list, icon, text) {
  const li = el("li", "inbox-empty");
  li.append(iconEl(icon, "fa-2x mb-2 d-block"), el("span", "", text));
  list.replaceChildren(li);
  list.setAttribute("aria-busy", "false");
}

/**
 * Shows an error with a retry button in a list.
 * @param {HTMLElement} list - The list.
 * @param {string} message - Error message.
 * @param {Function} retry - Called when the user retries.
 */
function showError(list, message, retry) {
  const li = el(
    "li",
    "alert alert-danger d-flex align-items-center gap-2 mb-0"
  );
  li.append(iconEl("fa-circle-exclamation"), el("span", "me-auto", message));
  const button = el("button", "btn btn-sm btn-outline-danger", "Try again");
  button.type = "button";
  button.addEventListener("click", retry);
  li.append(button);
  list.replaceChildren(li);
  list.setAttribute("aria-busy", "false");
}

/**
 * Shows or hides a count badge.
 * @param {string} id - Badge element id.
 * @param {number|null} count - Count, or null to hide.
 */
function setCount(id, count) {
  const badge = document.getElementById(id);
  if (!badge) return;
  badge.textContent = count ? String(count) : "";
  badge.classList.toggle("d-none", !count);
}

/**
 * Fetches a JSON list and calls back with it, or with an error.
 * @param {string} url - Endpoint.
 * @param {Function} onSuccess - Called with the list.
 * @param {Function} onError - Called with an Error.
 * @param {Function} [onDone] - Called after either callback.
 */
function fetchList(url, onSuccess, onError, onDone) {
  const request = new XMLHttpRequest();
  request.open("GET", url);
  request.setRequestHeader("Accept", "application/json");

  const finish = (callback, value) => {
    callback(value);
    if (onDone) onDone();
  };

  request.onload = () => {
    let data = null;
    try {
      data = JSON.parse(request.responseText);
    } catch (error) {
      finish(onError, new Error(`Invalid response (HTTP ${request.status}).`));
      return;
    }
    if (data && data.error) {
      finish(onError, new Error(data.error));
    } else if (!Array.isArray(data)) {
      finish(onError, new Error("Unexpected response."));
    } else {
      finish(onSuccess, data);
    }
  };
  request.onerror = () => finish(onError, new Error("Network error."));
  request.send();
}

/**
 * Loads and renders the "Waiting on you" section.
 * @param {Function} [onDone] - Called once the section is rendered.
 */
function loadConfirmations(onDone) {
  const list = document.getElementById("waiting-on-you-list");
  showSkeleton(list, 2);

  fetchList(
    "/api/v1/pending-confirmations",
    (items) => {
      setCount("waiting-on-you-count", items.length);
      if (items.length === 0) {
        showEmpty(list, "fa-circle-check", "Nothing is waiting on you.");
        return;
      }
      list.replaceChildren(...items.map(buildConfirmationRow));
      list.setAttribute("aria-busy", "false");
    },
    (error) => {
      console.error("Error loading pending confirmations:", error);
      setCount("waiting-on-you-count", null);
      showError(list, "Couldn't load what is waiting on you.", () =>
        loadConfirmations()
      );
    },
    onDone
  );
}

/**
 * Fills a filter dropdown with the distinct values found, keeping the
 * current selection when it still exists.
 * @param {HTMLSelectElement} select - The dropdown.
 * @param {Array<{value: string, label: string}>} options - Options.
 */
function fillFilter(select, options) {
  const current = select.value;
  const first = select.options[0];
  select.replaceChildren(first);
  options.forEach(({ value, label }) => {
    const option = el("option", "", label);
    option.value = value;
    select.append(option);
  });
  select.value = options.some((o) => o.value === current) ? current : "";
}

/**
 * Renders the notifications list using the search and filters.
 */
function renderNotifications() {
  const list = document.getElementById("notifications-list");
  const query = document
    .getElementById("notifications-search")
    .value.trim()
    .toLowerCase();
  const type = document.getElementById("notifications-type-filter").value;
  const repo = document.getElementById("notifications-repo-filter").value;
  const tab = inboxState.tab;
  const all = inboxState.notifications.filter(
    (n) => tab === "all" || (tab === "read") === Boolean(n.isRead)
  );

  if (all.length === 0) {
    const [icon, text] = EMPTY_TAB_STATES.get(tab);
    showEmpty(list, icon, text);
    return;
  }

  const visible = all.filter((n) => {
    const fullRepo = repositoryOf(n);
    if (type && n.type !== type) return false;
    if (repo && fullRepo !== repo) return false;
    if (!query) return true;
    return [n.title, n.message, fullRepo]
      .filter((v) => typeof v === "string")
      .some((v) => v.toLowerCase().includes(query));
  });

  if (visible.length === 0) {
    showEmpty(list, "fa-filter", "No notifications match these filters.");
    return;
  }
  list.replaceChildren(...visible.map(buildNotificationRow));
  list.setAttribute("aria-busy", "false");
}

/**
 * Updates the tab counts from the loaded notifications.
 */
function updateNotificationCounts() {
  const all = inboxState.notifications;
  const unread = all.filter((n) => !n.isRead).length;
  setCount("notifications-all-count", all.length);
  setCount("notifications-unread-count", unread);
  setCount("notifications-read-count", all.length - unread);
}

/**
 * Switches the notifications tab, keeping it in the URL hash so a reload or
 * a shared link opens the same tab.
 * @param {string} tab - "all", "unread" or "read".
 * @param {boolean} [render] - Whether to render the list (false before the first load).
 */
function selectNotificationsTab(tab, render = true) {
  inboxState.tab = NOTIFICATION_TABS.has(tab) ? tab : "all";
  document.querySelectorAll(".inbox-tab").forEach((button) => {
    const active = button.dataset.filter === inboxState.tab;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
  });
  history.replaceState(
    null,
    "",
    inboxState.tab === "all"
      ? window.location.pathname + window.location.search
      : `#${inboxState.tab}`
  );
  if (render) {
    renderNotifications();
  }
}

/**
 * Fills the type and repository filters from the loaded notifications.
 */
function updateFilters() {
  const types = [...new Set(inboxState.notifications.map((n) => n.type))]
    .filter(Boolean)
    .map((t) => ({ value: t, label: describeNotificationType(t).label }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const repos = [
    ...new Set(inboxState.notifications.map(repositoryOf).filter(Boolean)),
  ]
    .sort((a, b) => a.localeCompare(b))
    .map((r) => ({ value: r, label: r }));

  fillFilter(document.getElementById("notifications-type-filter"), types);
  fillFilter(document.getElementById("notifications-repo-filter"), repos);
}

/**
 * Loads unread notifications and renders them.
 * @param {Function} [onDone] - Called once the section is rendered.
 */
function loadNotifications(onDone) {
  const list = document.getElementById("notifications-list");
  const toolbar = document.getElementById("notifications-toolbar");
  showSkeleton(list, 4);

  fetchList(
    "/api/v1/notifications?status=all",
    (items) => {
      inboxState.notifications = items.filter(
        (n) => n && typeof n === "object"
      );
      // Flagged as read here, but the API may not have caught up yet.
      inboxState.notifications.forEach((n) => {
        if (!n.isRead && locallyReadNotifications.has(n.sequence)) {
          n.isRead = true;
          n.readAt = formatApiDate(new Date());
        }
      });
      updateNotificationCounts();
      updateFilters();
      toolbar.hidden = inboxState.notifications.length < 2;
      renderNotifications();
    },
    (error) => {
      console.error("Error loading notifications:", error);
      ["all", "unread", "read"].forEach((tab) =>
        setCount(`notifications-${tab}-count`, null)
      );
      toolbar.hidden = true;
      showError(list, "Couldn't load your notifications.", () =>
        loadNotifications()
      );
    },
    onDone
  );
}

/**
 * Reloads both sections and updates the "last updated" text.
 */
function refreshInbox() {
  const button = document.getElementById("inbox-refresh-btn");
  const icon = button.querySelector("i");
  const lastUpdated = document.getElementById("inbox-last-updated");
  let pending = 2;

  const finish = () => {
    pending -= 1;
    if (pending > 0) return;
    button.disabled = false;
    icon.classList.remove("fa-spin");
    const time = new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
    lastUpdated.textContent = `Updated ${time}`;
  };

  button.disabled = true;
  icon.classList.add("fa-spin");
  loadConfirmations(finish);
  loadNotifications(finish);
}

document.addEventListener("DOMContentLoaded", () => {
  document
    .getElementById("inbox-refresh-btn")
    .addEventListener("click", refreshInbox);
  document
    .getElementById("notifications-search")
    .addEventListener("input", renderNotifications);
  document
    .getElementById("notifications-type-filter")
    .addEventListener("change", renderNotifications);
  document
    .getElementById("notifications-repo-filter")
    .addEventListener("change", renderNotifications);
  document.querySelectorAll(".inbox-tab").forEach((button) => {
    button.addEventListener("click", () =>
      selectNotificationsTab(button.dataset.filter)
    );
  });
  selectNotificationsTab(inboxState.tab, false);
  document.addEventListener("notifications:read", onNotificationsRead);

  refreshInbox();
});
