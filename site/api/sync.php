<?php
// Sync-Endpunkt für Apache + PHP (z. B. Manitu). Gleiches Protokoll wie
// netlify/functions/sync/handler.mjs: der Server sieht nur Chiffretext.
// Die App ruft immer "api/sync" auf; die .htaccess leitet auf diese Datei um.
// Der Ablage-Key ist SHA-256(Token), die Daten lassen sich also nicht auf ein Token zurückführen.

declare(strict_types=1);

const MAX_BYTES = 4 * 1024 * 1024;

function respond(int $status, ?array $body = null): void
{
    http_response_code($status);
    header('Content-Type: application/json');
    header('Cache-Control: no-store');
    if ($body !== null) {
        echo json_encode($body, JSON_UNESCAPED_SLASHES);
    }
    exit;
}

function etag(string $data): string
{
    return '"' . hash('sha256', $data) . '"';
}

function bearer_token(): ?string
{
    $header = (string) ($_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '');
    if ($header === '' && function_exists('getallheaders')) {
        foreach (getallheaders() as $name => $value) {
            if (strcasecmp((string) $name, 'Authorization') === 0) {
                $header = (string) $value;
                break;
            }
        }
    }
    return preg_match('/^Bearer ([0-9a-f]{64})$/', $header, $m) === 1 ? $m[1] : null;
}

// Standard: ein Verzeichnis neben dem Webroot, also nicht per HTTP erreichbar.
// Über "SetEnv MONEYPLANZ_DATA_DIR /pfad" in der .htaccess umstellbar.
function data_dir(): string
{
    $dir = (string) (getenv('MONEYPLANZ_DATA_DIR') ?: dirname(__DIR__, 2) . '/moneyplanz-data');
    if (!is_dir($dir) && !@mkdir($dir, 0770, true) && !is_dir($dir)) {
        throw new RuntimeException('Datenverzeichnis nicht beschreibbar: ' . $dir);
    }
    $guard = $dir . '/.htaccess';
    if (!file_exists($guard)) {
        @file_put_contents($guard, "Require all denied\n<IfModule !mod_authz_core.c>\n  Deny from all\n</IfModule>\n");
    }
    return $dir;
}

function lock_file(string $dir)
{
    $lock = fopen($dir . '/.lock', 'c');
    if ($lock === false || !flock($lock, LOCK_EX)) {
        respond(500, ['error' => 'server error']);
    }
    return $lock;
}

try {
    $token = bearer_token();
    if ($token === null) {
        respond(401, ['error' => 'unauthorized']);
    }

    $dir = data_dir();
    $file = $dir . '/' . hash('sha256', $token) . '.json';
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

    if ($method === 'GET') {
        $data = @file_get_contents($file);
        if ($data === false) {
            respond(404, ['error' => 'not found']);
        }
        respond(200, ['etag' => etag($data), 'data' => $data]);
    }

    if ($method === 'PUT') {
        $raw = (string) file_get_contents('php://input');
        if (strlen($raw) > MAX_BYTES) {
            respond(413, ['error' => 'Datenmenge zu groß']);
        }
        $body = json_decode($raw, true);
        if (!is_array($body) || !isset($body['data']) || !is_string($body['data'])
            || strpos($body['data'], '"finanzplan-vault"') === false) {
            respond(400, ['error' => 'invalid payload']);
        }
        $base = isset($body['base']) && $body['base'] !== null ? (string) $body['base'] : null;

        lock_file($dir);
        $current = @file_get_contents($file);
        if ($base === null ? $current !== false : ($current === false || etag($current) !== $base)) {
            respond(409, ['error' => 'conflict', 'etag' => $current === false ? null : etag($current)]);
        }
        // Erst in eine temporäre Datei schreiben, dann umbenennen: Leser sehen nie eine halbe Datei.
        $tmp = $file . '.' . bin2hex(random_bytes(8)) . '.tmp';
        if (file_put_contents($tmp, $body['data']) === false || !rename($tmp, $file)) {
            @unlink($tmp);
            respond(500, ['error' => 'server error']);
        }
        @chmod($file, 0660);
        respond(200, ['etag' => etag($body['data'])]);
    }

    if ($method === 'DELETE') {
        lock_file($dir);
        if (is_file($file)) {
            @unlink($file);
        }
        http_response_code(204);
        header('Cache-Control: no-store');
        exit;
    }

    respond(405, ['error' => 'method not allowed']);
} catch (Throwable $e) {
    error_log('MoneyPlanZ sync: ' . $e->getMessage());
    respond(500, ['error' => 'server error']);
}
