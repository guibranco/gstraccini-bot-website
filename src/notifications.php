<?php
require_once "includes/session.php";

if ($isAuthenticated === false) {
    header('Location: signin.php?redirectUrl=' . urlencode($_SERVER['REQUEST_URI'] ?? '/'));
    exit();
}

$user = $_SESSION['user'];
$title = "Notifications";
?>

<!DOCTYPE html>
<html lang="en">

<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>GStraccini Bot | <?php echo $title; ?></title>
    <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css">
    <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.0.0-beta3/css/all.min.css">
    <link rel="stylesheet" href="/static/user.css?v=<?php echo filemtime(__DIR__ . "/static/user.css"); ?>">
</head>

<body>
    <?php require_once 'includes/header.php'; ?>

    <main class="container inbox-page my-4">
        <div class="inbox-page-header">
            <div>
                <h1 class="h3 mb-1">Notifications</h1>
                <p class="text-body-secondary mb-0">What the bot needs from you, and what happened in your repositories.</p>
            </div>
            <div class="d-flex align-items-center gap-2">
                <small class="text-body-secondary" id="inbox-last-updated" aria-live="polite"></small>
                <button type="button" class="btn btn-outline-primary btn-sm" id="inbox-refresh-btn">
                    <i class="fas fa-rotate" aria-hidden="true"></i> Refresh
                </button>
            </div>
        </div>

        <section class="inbox-section" aria-labelledby="waiting-on-you-heading">
            <div class="inbox-section-header">
                <h2 class="h5 mb-0" id="waiting-on-you-heading">
                    <i class="fas fa-hand-point-right text-warning me-2" aria-hidden="true"></i>Waiting on you
                    <span class="badge rounded-pill text-bg-warning ms-1 d-none" id="waiting-on-you-count"></span>
                </h2>
                <small class="text-body-secondary">Bot comments that need you to pick an option on the pull request.</small>
            </div>
            <ul class="inbox-list" id="waiting-on-you-list" aria-busy="true"></ul>
        </section>

        <section class="inbox-section" aria-labelledby="notifications-heading">
            <div class="inbox-section-header">
                <h2 class="h5 mb-0" id="notifications-heading">
                    <i class="fas fa-bell text-primary me-2" aria-hidden="true"></i>Notifications
                </h2>
                <small class="text-body-secondary">Opening a notification marks it as read; read ones stay here, not in the bell.</small>
            </div>

            <div class="inbox-tabs" role="tablist" aria-label="Show notifications">
                <button type="button" class="btn inbox-tab active" id="notifications-tab-all" data-filter="all"
                    role="tab" aria-selected="true" aria-controls="notifications-list">
                    <i class="fas fa-list" aria-hidden="true"></i> View All
                    <span class="inbox-tab-count d-none" id="notifications-all-count"></span>
                </button>
                <button type="button" class="btn inbox-tab" id="notifications-tab-unread" data-filter="unread"
                    role="tab" aria-selected="false" aria-controls="notifications-list">
                    <i class="fas fa-envelope" aria-hidden="true"></i> Unread
                    <span class="inbox-tab-count d-none" id="notifications-unread-count"></span>
                </button>
                <button type="button" class="btn inbox-tab" id="notifications-tab-read" data-filter="read"
                    role="tab" aria-selected="false" aria-controls="notifications-list">
                    <i class="fas fa-envelope-open" aria-hidden="true"></i> Read
                    <span class="inbox-tab-count d-none" id="notifications-read-count"></span>
                </button>
            </div>

            <div class="inbox-toolbar" id="notifications-toolbar" hidden>
                <div class="input-group input-group-sm inbox-search">
                    <span class="input-group-text"><i class="fas fa-magnifying-glass" aria-hidden="true"></i></span>
                    <input type="search" class="form-control" id="notifications-search"
                        placeholder="Search title, message or repository" aria-label="Search notifications">
                </div>
                <select class="form-select form-select-sm inbox-filter" id="notifications-type-filter"
                    aria-label="Filter by type">
                    <option value="">All types</option>
                </select>
                <select class="form-select form-select-sm inbox-filter" id="notifications-repo-filter"
                    aria-label="Filter by repository">
                    <option value="">All repositories</option>
                </select>
            </div>

            <ul class="inbox-list" id="notifications-list" role="tabpanel" aria-busy="true"></ul>
        </section>
    </main>

    <?php require_once "includes/footer.php"; ?>
    <script src="static/notifications-page.js?v=<?php echo filemtime(__DIR__ . "/static/notifications-page.js"); ?>"></script>
</body>

</html>
