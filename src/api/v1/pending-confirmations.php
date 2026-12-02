<?php
/**
 * API endpoint for the bot comments still waiting on a decision from the
 * signed-in user (version bump, .infisicalignore approval, breaking change),
 * scoped to their GitHub user id. Only items in the `pending` status are listed.
 */

require_once "../../includes/api-guards.php";

ensureConfigurationFileExists("../../webhook.secrets.php", basename(__FILE__));

require_once "../../webhook.secrets.php";
require_once "../../includes/session.php";

ensureAuthenticated($isAuthenticated, basename(__FILE__));

header('Content-Type: application/json');

$url = appendUserIdParam($gstracciniApiUrl."v1/pending-confirmations/", getCurrentUserId()).'&status=pending';

proxyJsonFromUpstream($url, 'pending confirmations', ["X-Api-Key: $gstracciniApiKey"]);
