/**
 * Creates a plain (non-link) item for the notifications list, e.g. loading or empty states.
 * @param {string} text - Text to display.
 * @param {string} [className] - CSS class for the item.
 * @returns {HTMLLIElement} The list item.
 */
function createMenuItem(text, className = "notifications-empty") {
  const item = document.createElement("li");
  item.className = className;
  item.textContent = text;
  return item;
}

/**
 * Font Awesome icon per notification type; others use the bell.
 */
const NOTIFICATION_ICONS = new Map([
  ["pull_request_ready_to_merge", "fa-code-merge"],
  ["dependency_problem", "fa-box-open"],
  ["integration_error", "fa-key"],
  ["workflow_run_approval", "fa-user-check"],
  ["merge_conflict", "fa-code-compare"],
]);

/**
 * Where a notification without its own link leads, by type.
 */
const NOTIFICATION_FALLBACK_URLS = new Map([
  ["integration_error", "/integrations.php"],
]);

/**
 * Creates a Facebook-style notification row: round icon, title, and a muted meta line.
 * Links to GitHub open in a new tab; links within the site (e.g. Integrations) don't.
 * @param {string} href - Link destination.
 * @param {string} title - Notification title.
 * @param {string} meta - Secondary line (repository, collapsed count).
 * @param {string} [type] - Notification type, for its icon.
 * @returns {HTMLLIElement} The list item.
 */
function createNotificationItem(href, title, meta, type) {
  const item = document.createElement("li");

  const link = document.createElement("a");
  link.className = "notification-item";
  link.href = href;
  if (!href.startsWith("/")) {
    link.target = "_blank";
    link.rel = "noopener noreferrer";
  }
  link.setAttribute("aria-label", `Notification: ${title}`);

  const icon = document.createElement("span");
  icon.className = "notification-icon";
  icon.setAttribute("aria-hidden", "true");
  const iconGlyph = document.createElement("i");
  iconGlyph.className = `fas ${NOTIFICATION_ICONS.get(type) || "fa-bell"}`;
  icon.appendChild(iconGlyph);

  const body = document.createElement("span");
  body.className = "notification-body";

  const titleElement = document.createElement("span");
  titleElement.className = "notification-title d-block";
  titleElement.textContent = title;
  body.appendChild(titleElement);

  if (meta) {
    const metaElement = document.createElement("span");
    metaElement.className = "notification-meta d-block";
    metaElement.textContent = meta;
    body.appendChild(metaElement);
  }

  link.append(icon, body);
  item.appendChild(link);
  return item;
}

/**
 * Replaces the list content with an error item.
 * @param {string} message - Error message to display.
 */
function showNotificationsError(message) {
  const notificationsMenu = document.getElementById("notificationsMenu");
  notificationsMenu.replaceChildren(
    createMenuItem(message, "notifications-error text-bg-danger")
  );
}

/**
 * Fetches the signed-in user's notifications and renders them in the dropdown.
 */
function fetchNotifications() {
  fetch("/api/v1/notifications")
    .then((response) => response.json())
    .then((data) => {
      if (data.error) {
        console.error("Error fetching notifications:", data.error);
        showNotificationsError(data.error);
      } else {
        processNotifications(data);
      }
    })
    .catch((error) => {
      console.error("Error:", error);
      showNotificationsError("Failed to load notifications.");
    });
}

/**
 * Keeps only one notification per type per repository for the popup.
 * The API returns notifications newest first, so the first one seen for each
 * type/repository pair is the latest; the others are counted as collapsed.
 * @param {Array<object>} notifications - Notifications from the API.
 * @returns {Array<{notification: object, collapsed: number}>} One entry per type/repository pair.
 */
function groupNotificationsByTypeAndRepository(notifications) {
  const groups = new Map();

  notifications.forEach((notification) => {
    if (!notification || typeof notification !== "object") {
      console.warn("Skipping malformed notification:", notification);
      return;
    }

    const key = [
      notification.type ?? "",
      notification.repositoryOwner ?? "",
      notification.repositoryName ?? "",
    ]
      .join("\u0000")
      .toLowerCase();

    const group = groups.get(key);
    if (group) {
      group.collapsed += 1;
    } else {
      groups.set(key, { notification, collapsed: 0 });
    }
  });

  return Array.from(groups.values());
}

/**
 * Returns a safe http(s) URL for a notification link, or "#" when missing or invalid.
 * The URL is not re-encoded, so existing escapes (e.g. %3A) are preserved.
 * @param {unknown} url - URL from the API.
 * @returns {string} The URL to use as the link href.
 */
function toSafeHref(url) {
  if (typeof url !== "string" || url === "") {
    return "#";
  }
  try {
    const parsed = new URL(url, window.location.origin);
    return parsed.protocol === "https:" || parsed.protocol === "http:"
      ? parsed.href
      : "#";
  } catch (error) {
    console.warn("Ignoring invalid notification URL:", url, error);
    return "#";
  }
}

/**
 * Renders notifications from the GStraccini API in the header dropdown list.
 * @param {Array<{title: string, url: string, repositoryOwner: string, repositoryName: string}>} notifications - Notifications to render.
 */
function processNotifications(notifications) {
  const notificationsMenu = document.getElementById("notificationsMenu");
  const notificationCount = document.getElementById("notification-count");

  notificationsMenu.replaceChildren();

  if (!Array.isArray(notifications)) {
    console.error("Unexpected notifications payload:", notifications);
    showNotificationsError("Failed to load notifications.");
    notificationCount.textContent = "";
    return;
  }

  if (notifications.length === 0) {
    notificationsMenu.appendChild(createMenuItem("No new notifications."));
    notificationCount.textContent = "";
    return;
  }

  // Items come from the GStraccini API (via /api/v1/notifications), not straight from GitHub:
  // { type, title, url, repositoryOwner, repositoryName, ... }, newest first.
  // The popup shows one per type per repository; the full list is on notifications.php.
  groupNotificationsByTypeAndRepository(notifications).forEach(
    ({ notification, collapsed }) => {
      const title =
        typeof notification.title === "string" && notification.title !== ""
          ? notification.title
          : "(untitled)";
      const repo = [notification.repositoryOwner, notification.repositoryName]
        .filter(Boolean)
        .join("/");
      const meta = [repo, collapsed > 0 ? `+${collapsed} more` : ""]
        .filter(Boolean)
        .join(" · ");
      const ownHref = toSafeHref(notification.url);
      const href =
        ownHref === "#"
          ? NOTIFICATION_FALLBACK_URLS.get(notification.type) || "#"
          : ownHref;

      notificationsMenu.appendChild(
        createNotificationItem(href, title, meta, notification.type)
      );
    }
  );
  notificationCount.textContent =
    notifications.length > 9 ? "9+" : notifications.length;
}

/**
 * Wires up the notifications dropdown once the DOM is ready.
 */
function initNotifications() {
  const notificationsDropdown = document.getElementById(
    "notificationsDropdown"
  );
  if (!notificationsDropdown) {
    console.error("Notifications dropdown element not found");
    return;
  }

  notificationsDropdown.addEventListener("click", fetchNotifications);
  fetchNotifications();
}

document.addEventListener("DOMContentLoaded", initNotifications);
