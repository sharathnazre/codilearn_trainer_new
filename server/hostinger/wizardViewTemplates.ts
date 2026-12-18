export const installWizardPhpTemplate = `<?php
declare(strict_types=1);

$appRoot = dirname(__DIR__, 2);
require_once $appRoot . '/app/config/paths.php';
require_once $appRoot . '/app/services/InstallerService.php';
require_once $appRoot . '/app/services/MigrationService.php';

if (session_status() === PHP_SESSION_NONE) {
    session_set_cookie_params([
        'lifetime' => 3600,
        'path' => '/',
        'secure' => isset($_SERVER['HTTPS']) && $_SERVER['HTTPS'] === 'on',
        'httponly' => true,
        'samesite' => 'Lax',
    ]);
    session_start();
}

function inst_e(?string $v): string {
    return htmlspecialchars((string)$v, ENT_QUOTES | ENT_HTML5, 'UTF-8');
}
function inst_csrf(): string {
    if (empty($_SESSION['_inst_csrf'])) {
        $_SESSION['_inst_csrf'] = bin2hex(random_bytes(32));
    }
    return $_SESSION['_inst_csrf'];
}
function inst_verify_csrf(?string $token): bool {
    return !empty($token) && !empty($_SESSION['_inst_csrf']) && hash_equals($_SESSION['_inst_csrf'], $token);
}

$baseUrl = rtrim(dirname(dirname((string)($_SERVER['SCRIPT_NAME'] ?? '/install/index.php'))), '/');
$loginUrl = ($baseUrl === '' ? '' : $baseUrl) . '/?route=login';

// Security Lock: reject installer once installed.lock + config exist
if (InstallerService::isInstalled()) {
    if ($_SERVER['REQUEST_METHOD'] === 'POST') {
        http_response_code(403);
        exit('Installation is already locked. Public installer access is disabled.');
    }
    header('Location: ' . $loginUrl);
    exit;
}

$step = max(1, min(6, (int)($_GET['step'] ?? $_POST['step'] ?? ($_SESSION['installer']['step'] ?? 1))));
$req = InstallerService::checkRequirements();
$error = null;
$info = null;
$_SESSION['installer'] = $_SESSION['installer'] ?? [
    'step' => 1,
    'db' => ['host' => 'localhost', 'name' => '', 'user' => '', 'pass' => ''],
    'dbTested' => false,
    'existingData' => false,
    'schemaInstalled' => false,
    'adminCreated' => false,
    'appConfigSaved' => false,
    'appConfig' => [
        'appName' => 'codiLearn Training Management',
        'appUrl' => 'https://trainer.codilearn.com',
        'timeZone' => 'Asia/Kolkata',
        'defaultLanguage' => 'English',
    ],
];

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    if (!inst_verify_csrf($_POST['_csrf'] ?? null)) {
        http_response_code(400);
        $error = 'Invalid security token. Please reload and try again.';
    } else {
        $action = (string)($_POST['action'] ?? '');
        try {
            if ($action === 'step1_continue') {
                if (!$req['ready']) {
                    throw new RuntimeException('Resolve all PHP version, extension, and directory permission checks before continuing.');
                }
                $_SESSION['installer']['step'] = 2;
                $step = 2;
            } elseif ($action === 'test_db' || $action === 'step2_continue') {
                $dbHost = trim((string)($_POST['db_host'] ?? 'localhost'));
                $dbName = trim((string)($_POST['db_name'] ?? ''));
                $dbUser = trim((string)($_POST['db_user'] ?? ''));
                $dbPass = (string)($_POST['db_pass'] ?? '');
                if ($dbName === '' || $dbUser === '') {
                    throw new InvalidArgumentException('Database Name and Database Username are required.');
                }
                $probe = InstallerService::testDatabase($dbHost, $dbName, $dbUser, $dbPass);
                $_SESSION['installer']['db'] = ['host' => $dbHost, 'name' => $dbName, 'user' => $dbUser, 'pass' => $dbPass];
                $_SESSION['installer']['dbTested'] = true;
                $_SESSION['installer']['existingData'] = $probe['existingData'];
                $_SESSION['installer']['probe'] = [
                    'serverVersion' => $probe['serverVersion'],
                    'tableCount' => $probe['tableCount'],
                    'existingCounts' => $probe['existingCounts'],
                ];
                if ($action === 'step2_continue') {
                    $_SESSION['installer']['step'] = 3;
                    $step = 3;
                } else {
                    $info = 'MySQL connection succeeded (' . $probe['serverVersion'] . '). ' . ($probe['existingData'] ? 'Existing application data detected — safe recovery/migration mode ready.' : 'Database ready for fresh schema creation.');
                }
            } elseif ($action === 'step3_install') {
                $db = $_SESSION['installer']['db'];
                if (empty($_SESSION['installer']['dbTested'])) {
                    throw new RuntimeException('Please test and validate the database connection first.');
                }
                $mode = (string)($_POST['install_mode'] ?? 'fresh');
                $pdo = InstallerService::connect($db['host'], $db['name'], $db['user'], $db['pass']);
                InstallerService::installSchemaAndDefaults($pdo, $mode);
                MigrationService::applyPending($pdo, 'installer');
                $_SESSION['installer']['schemaInstalled'] = true;
                $_SESSION['installer']['step'] = 4;
                $step = 4;
            } elseif ($action === 'step4_admin') {
                $db = $_SESSION['installer']['db'];
                if (empty($_SESSION['installer']['schemaInstalled'])) {
                    throw new RuntimeException('Run Step 3 Database Installation first.');
                }
                $pdo = InstallerService::connect($db['host'], $db['name'], $db['user'], $db['pass']);
                $adminMode = (string)($_POST['admin_mode'] ?? 'create');
                if ($adminMode === 'keep_existing' && !empty($_SESSION['installer']['existingData'])) {
                    $adminCount = (int)$pdo->query("SELECT COUNT(*) FROM users u JOIN user_roles r ON r.id = u.role_id WHERE r.role_key = 'admin'")->fetchColumn();
                    if ($adminCount <= 0) {
                        throw new RuntimeException('No existing Super Admin account found; please create one.');
                    }
                } else {
                    $pass = (string)($_POST['password'] ?? '');
                    $confirm = (string)($_POST['confirm_password'] ?? '');
                    if ($pass !== $confirm) {
                        throw new InvalidArgumentException('Password and Confirm Password do not match.');
                    }
                    InstallerService::createSuperAdmin(
                        $pdo,
                        (string)($_POST['full_name'] ?? ''),
                        (string)($_POST['email'] ?? ''),
                        (string)($_POST['username'] ?? ''),
                        $pass
                    );
                }
                $_SESSION['installer']['adminCreated'] = true;
                $_SESSION['installer']['step'] = 5;
                $step = 5;
            } elseif ($action === 'step5_config') {
                $db = $_SESSION['installer']['db'];
                $appName = trim((string)($_POST['app_name'] ?? 'codiLearn Training Management'));
                $appUrl = rtrim(trim((string)($_POST['app_url'] ?? 'https://trainer.codilearn.com')), '/');
                $tz = trim((string)($_POST['timezone'] ?? 'Asia/Kolkata'));
                $lang = trim((string)($_POST['default_language'] ?? 'English'));
                if ($appName === '' || !filter_var($appUrl, FILTER_VALIDATE_URL)) {
                    throw new InvalidArgumentException('Valid Application Name and HTTPS/HTTP URL are required.');
                }
                $pdo = InstallerService::connect($db['host'], $db['name'], $db['user'], $db['pass']);
                InstallerService::saveAppConfiguration($pdo, $appName, $appUrl, $tz, $lang);
                $appConfig = ['appName' => $appName, 'appUrl' => $appUrl, 'timeZone' => $tz, 'defaultLanguage' => $lang];
                InstallerService::writeProtectedConfigAndLock($db, $appConfig);
                $_SESSION['installer']['appConfigSaved'] = true;
                $_SESSION['installer']['appConfig'] = $appConfig;
                $_SESSION['installer']['step'] = 6;
                $step = 6;
                $loginUrl = $appUrl . '/?route=login';
                unset($_SESSION['installer']['db']['pass']);
            }
        } catch (Throwable $e) {
            $error = $e->getMessage();
        }
    }
}

$inst = $_SESSION['installer'];
$stepsMeta = [1 => 'Welcome', 2 => 'Database', 3 => 'Install DB', 4 => 'Admin Account', 5 => 'App Config', 6 => 'Finish'];
?>
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>codiLearn Installer Wizard</title>
  <link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" rel="stylesheet" />
</head>
<body class="bg-light py-4">
<div class="container" style="max-width: 820px;">
  <div class="bg-white border rounded-3 p-4 mb-3">
    <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
      <div>
        <h1 class="h4 fw-bold mb-0">codiLearn Training Management Installer</h1>
        <div class="text-muted small">Version 2.0.0 · Hostinger Business PHP 8.2+ &amp; MySQL Automated Setup</div>
      </div>
      <span class="small text-secondary font-monospace">Step <?= $step ?> of 6</span>
    </div>
    <div class="row g-2 mb-3">
      <?php foreach ($stepsMeta as $num => $lbl): ?>
        <div class="col-4 col-md-2">
          <div class="border rounded px-2 py-1 text-center small <?= $num === $step ? 'border-primary bg-primary-subtle fw-semibold text-primary' : ($num < $step ? 'border-success text-success' : 'text-muted') ?>">
            <?= $num ?>. <?= inst_e($lbl) ?>
          </div>
        </div>
      <?php endforeach; ?>
    </div>

    <?php if ($error): ?><div class="alert alert-danger small"><?= inst_e($error) ?></div><?php endif; ?>
    <?php if ($info): ?><div class="alert alert-info small"><?= inst_e($info) ?></div><?php endif; ?>

    <?php if ($step === 1): ?>
      <h2 class="h5 fw-bold mb-3">Step 1: Welcome &amp; Server Requirements</h2>
      <p class="small text-muted">Verifying PHP version, required extensions, and writable persistent storage directories.</p>
      <table class="table table-sm small mb-3">
        <tr><th>PHP Version (&gt;= 8.2)</th><td class="font-monospace"><?= inst_e($req['phpVersion']) ?></td><td class="<?= $req['phpOk'] ? 'text-success fw-semibold' : 'text-danger fw-semibold' ?>"><?= $req['phpOk'] ? 'Pass' : 'Fail' ?></td></tr>
        <?php foreach ($req['extensions'] as $ext): ?>
          <tr><td>Extension: <span class="font-monospace"><?= inst_e($ext['name']) ?></span></td><td>Required</td><td class="<?= $ext['loaded'] ? 'text-success fw-semibold' : 'text-danger fw-semibold' ?>"><?= $ext['loaded'] ? 'Loaded' : 'Missing' ?></td></tr>
        <?php endforeach; ?>
        <?php foreach ($req['permissions'] as $perm): ?>
          <tr><td><?= inst_e($perm['label']) ?></td><td>Writable</td><td class="<?= $perm['writable'] ? 'text-success fw-semibold' : 'text-danger fw-semibold' ?>"><?= $perm['writable'] ? 'Writable' : 'Not Writable' ?></td></tr>
        <?php endforeach; ?>
      </table>
      <form method="post">
        <input type="hidden" name="_csrf" value="<?= inst_e(inst_csrf()) ?>" />
        <button type="submit" name="action" value="step1_continue" class="btn btn-primary" <?= $req['ready'] ? '' : 'disabled' ?>>Continue to Database Configuration</button>
      </form>

    <?php elseif ($step === 2): ?>
      <h2 class="h5 fw-bold mb-3">Step 2: Hostinger MySQL / MariaDB Configuration</h2>
      <p class="small text-muted">Enter the MySQL database and user created in Hostinger hPanel. Credentials are stored outside public web paths and never exposed in browser JS or Git.</p>
      <form method="post" class="row g-3 small">
        <input type="hidden" name="_csrf" value="<?= inst_e(inst_csrf()) ?>" />
        <div class="col-md-6">
          <label class="form-label fw-semibold">Database Host</label>
          <input name="db_host" class="form-control" value="<?= inst_e($inst['db']['host']) ?>" required />
        </div>
        <div class="col-md-6">
          <label class="form-label fw-semibold">Database Name</label>
          <input name="db_name" class="form-control" value="<?= inst_e($inst['db']['name']) ?>" placeholder="u123456_codilearn" required />
        </div>
        <div class="col-md-6">
          <label class="form-label fw-semibold">Database Username</label>
          <input name="db_user" class="form-control" value="<?= inst_e($inst['db']['user']) ?>" placeholder="u123456_admin" required />
        </div>
        <div class="col-md-6">
          <label class="form-label fw-semibold">Database Password</label>
          <input type="password" name="db_pass" class="form-control" autocomplete="new-password" />
        </div>
        <div class="col-12 d-flex gap-2">
          <button type="submit" name="action" value="test_db" class="btn btn-outline-primary">Test Database Connection</button>
          <button type="submit" name="action" value="step2_continue" class="btn btn-primary">Validate &amp; Continue</button>
        </div>
      </form>

    <?php elseif ($step === 3): ?>
      <h2 class="h5 fw-bold mb-3">Step 3: Database Installation</h2>
      <?php if (!empty($inst['existingData'])): ?>
        <div class="alert alert-warning small">
          <strong>Existing codiLearn records detected</strong> (Users: <?= (int)($inst['probe']['existingCounts']['users'] ?? 0) ?>, Learners: <?= (int)($inst['probe']['existingCounts']['learners'] ?? 0) ?>, Batches: <?= (int)($inst['probe']['existingCounts']['batches'] ?? 0) ?>).
          Installation will <strong>preserve all existing tables and data</strong> and run only missing tables and safe pending migrations.
        </div>
      <?php else: ?>
        <p class="small text-muted">Ready to create all relational tables, primary keys, foreign keys, indexes, default roles, permissions, sidebar configuration, and migration history idempotently.</p>
      <?php endif; ?>
      <form method="post">
        <input type="hidden" name="_csrf" value="<?= inst_e(inst_csrf()) ?>" />
        <input type="hidden" name="install_mode" value="<?= !empty($inst['existingData']) ? 'recover' : 'fresh' ?>" />
        <button type="submit" name="action" value="step3_install" class="btn btn-primary">
          <?= !empty($inst['existingData']) ? 'Run Safe Schema Migration & Preserve Data' : 'Create Database Tables & Defaults' ?>
        </button>
      </form>

    <?php elseif ($step === 4): ?>
      <h2 class="h5 fw-bold mb-3">Step 4: Create Super Admin Account</h2>
      <p class="small text-muted">No default public password is created. Set your own Super Admin credentials secured with PHP <code>password_hash()</code>.</p>
      <form method="post" class="row g-3 small">
        <input type="hidden" name="_csrf" value="<?= inst_e(inst_csrf()) ?>" />
        <?php if (!empty($inst['existingData'])): ?>
          <div class="col-12">
            <label class="form-label fw-semibold">Account Setup Mode</label>
            <select name="admin_mode" class="form-select">
              <option value="keep_existing">Keep Existing Admin Account(s) (Recommended)</option>
              <option value="create">Create Additional Super Admin Account</option>
            </select>
          </div>
        <?php endif; ?>
        <div class="col-md-6"><label class="form-label fw-semibold">Administrator Name</label><input name="full_name" class="form-control" <?= empty($inst['existingData']) ? 'required' : '' ?> /></div>
        <div class="col-md-6"><label class="form-label fw-semibold">Email</label><input type="email" name="email" class="form-control" <?= empty($inst['existingData']) ? 'required' : '' ?> /></div>
        <div class="col-md-4"><label class="form-label fw-semibold">Username</label><input name="username" class="form-control" <?= empty($inst['existingData']) ? 'required' : '' ?> /></div>
        <div class="col-md-4"><label class="form-label fw-semibold">Password (min 8 chars)</label><input type="password" name="password" minlength="8" class="form-control" <?= empty($inst['existingData']) ? 'required' : '' ?> /></div>
        <div class="col-md-4"><label class="form-label fw-semibold">Confirm Password</label><input type="password" name="confirm_password" minlength="8" class="form-control" <?= empty($inst['existingData']) ? 'required' : '' ?> /></div>
        <div class="col-12"><button type="submit" name="action" value="step4_admin" class="btn btn-primary">Save Admin Account &amp; Continue</button></div>
      </form>

    <?php elseif ($step === 5): ?>
      <h2 class="h5 fw-bold mb-3">Step 5: Application Configuration</h2>
      <form method="post" class="row g-3 small">
        <input type="hidden" name="_csrf" value="<?= inst_e(inst_csrf()) ?>" />
        <div class="col-md-6"><label class="form-label fw-semibold">Application Name</label><input name="app_name" class="form-control" value="<?= inst_e($inst['appConfig']['appName']) ?>" required /></div>
        <div class="col-md-6"><label class="form-label fw-semibold">Application URL</label><input name="app_url" type="url" class="form-control" value="<?= inst_e($inst['appConfig']['appUrl']) ?>" required /></div>
        <div class="col-md-6"><label class="form-label fw-semibold">Time Zone</label><input name="timezone" class="form-control" value="<?= inst_e($inst['appConfig']['timeZone']) ?>" required /></div>
        <div class="col-md-6"><label class="form-label fw-semibold">Default Language</label><input name="default_language" class="form-control" value="<?= inst_e($inst['appConfig']['defaultLanguage']) ?>" required /></div>
        <div class="col-12"><button type="submit" name="action" value="step5_config" class="btn btn-primary">Save Configuration &amp; Lock Installer</button></div>
      </form>

    <?php else: ?>
      <h2 class="h5 fw-bold text-success mb-3">Step 6: Installation Complete</h2>
      <ul class="list-group list-group-flush small mb-3">
        <li class="list-group-item d-flex justify-content-between"><span>Database Connection</span><strong class="text-success">Successful</strong></li>
        <li class="list-group-item d-flex justify-content-between"><span>Database Tables &amp; Migrations</span><strong class="text-success">Created</strong></li>
        <li class="list-group-item d-flex justify-content-between"><span>Super Admin Account</span><strong class="text-success">Created</strong></li>
        <li class="list-group-item d-flex justify-content-between"><span>Application Configuration</span><strong class="text-success">Saved</strong></li>
        <li class="list-group-item d-flex justify-content-between"><span>Installation Lock</span><strong class="text-success">Complete (installed.lock active)</strong></li>
      </ul>
      <a href="<?= inst_e($loginUrl) ?>" class="btn btn-success fw-semibold">Go to Login</a>
    <?php endif; ?>
  </div>
</div>
</body>
</html>
`;

export const systemViewsPhpTemplates = {
  migrationsViewPhp: `<?php
/** @var array $migStatus */
/** @var string|null $error */
/** @var string|null $success */
?>
<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><title>Database Migrations - <?= e(APP_NAME) ?></title><link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" rel="stylesheet" /></head>
<body class="bg-light p-4">
<div class="container bg-white border rounded-3 p-4">
  <div class="d-flex justify-content-between align-items-center mb-3">
    <div><h1 class="h4 fw-bold mb-0">Database Migrations</h1><div class="small text-muted">Schema Version: <?= e($migStatus['currentSchemaVersion']) ?></div></div>
    <a href="?route=dashboard" class="btn btn-sm btn-outline-secondary">Dashboard</a>
  </div>
  <?php if (!empty($error)): ?><div class="alert alert-danger small"><?= e($error) ?></div><?php endif; ?>
  <?php if (!empty($success)): ?><div class="alert alert-success small"><?= e($success) ?></div><?php endif; ?>
  <form method="post" class="mb-3 d-flex gap-2 align-items-center">
    <input type="hidden" name="_csrf" value="<?= e(csrf_token()) ?>" />
    <button type="submit" name="action" value="apply" class="btn btn-primary btn-sm">Apply Pending Safe Migrations (<?= (int)$migStatus['pendingCount'] ?>)</button>
  </form>
  <table class="table table-sm small align-middle">
    <thead class="table-light"><tr><th>Version</th><th>Description</th><th>Status</th><th>Applied At</th><th>Action</th></tr></thead>
    <tbody>
      <?php foreach ($migStatus['migrations'] as $m): ?>
        <tr>
          <td class="font-monospace"><?= e($m['version']) ?></td>
          <td><?= e($m['description']) ?><?php if (!empty($m['error_message'])): ?><div class="text-danger"><?= e($m['error_message']) ?></div><?php endif; ?></td>
          <td><?= e($m['status']) ?></td>
          <td class="font-monospace"><?= e($m['applied_at'] ?? '—') ?></td>
          <td>
            <?php if ($m['status'] === 'applied' && !empty($m['reversible'])): ?>
              <form method="post" class="d-inline"><input type="hidden" name="_csrf" value="<?= e(csrf_token()) ?>" /><input type="hidden" name="version" value="<?= e($m['version']) ?>" /><button type="submit" name="action" value="rollback" class="btn btn-outline-secondary btn-sm">Rollback</button></form>
            <?php endif; ?>
          </td>
        </tr>
      <?php endforeach; ?>
    </tbody>
  </table>
</div>
</body>
</html>
`,
  diagnosticsViewPhp: `<?php
/** @var array $checks */
?>
<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><title>Installation Diagnostics - <?= e(APP_NAME) ?></title><link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" rel="stylesheet" /></head>
<body class="bg-light p-4">
<div class="container bg-white border rounded-3 p-4">
  <div class="d-flex justify-content-between align-items-center mb-3">
    <h1 class="h4 fw-bold mb-0">Installation &amp; System Diagnostics</h1>
    <a href="?route=dashboard" class="btn btn-sm btn-outline-secondary">Dashboard</a>
  </div>
  <table class="table table-sm small align-middle">
    <thead class="table-light"><tr><th>Check</th><th>Status</th><th>Details</th><th>Recommended Action</th></tr></thead>
    <tbody>
      <?php foreach ($checks as $c): ?>
        <tr>
          <td class="fw-semibold"><?= e($c['label']) ?></td>
          <td class="<?= $c['status'] === 'pass' ? 'text-success fw-semibold' : ($c['status'] === 'warn' ? 'text-warning fw-semibold' : 'text-danger fw-semibold') ?>"><?= e(strtoupper($c['status'])) ?></td>
          <td class="font-monospace"><?= e($c['detail']) ?></td>
          <td class="text-muted"><?= e($c['solution']) ?></td>
        </tr>
      <?php endforeach; ?>
    </tbody>
  </table>
</div>
</body>
</html>
`,
  backupsViewPhp: `<?php
/** @var array $snapshots */
/** @var string|null $error */
/** @var string|null $success */
?>
<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><title>Backup & Restore - <?= e(APP_NAME) ?></title><link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" rel="stylesheet" /></head>
<body class="bg-light p-4">
<div class="container bg-white border rounded-3 p-4">
  <div class="d-flex justify-content-between align-items-center mb-3">
    <h1 class="h4 fw-bold mb-0">Backup &amp; Restore</h1>
    <a href="?route=dashboard" class="btn btn-sm btn-outline-secondary">Dashboard</a>
  </div>
  <?php if (!empty($error)): ?><div class="alert alert-danger small"><?= e($error) ?></div><?php endif; ?>
  <?php if (!empty($success)): ?><div class="alert alert-success small"><?= e($success) ?></div><?php endif; ?>
  <form method="post" class="mb-3">
    <input type="hidden" name="_csrf" value="<?= e(csrf_token()) ?>" />
    <button type="submit" name="action" value="create" class="btn btn-primary btn-sm">Create Full Database Backup</button>
  </form>
  <table class="table table-sm small align-middle">
    <thead class="table-light"><tr><th>File</th><th>Schema</th><th>Size</th><th>Created</th><th>Actions</th></tr></thead>
    <tbody>
      <?php foreach ($snapshots as $b): ?>
        <tr>
          <td class="font-monospace"><?= e($b['filename']) ?></td>
          <td class="font-monospace"><?= e($b['schema_version']) ?></td>
          <td class="font-monospace"><?= number_format((int)$b['size_bytes']) ?> B</td>
          <td class="font-monospace"><?= e($b['created_at']) ?></td>
          <td>
            <a href="?route=backups&download=<?= urlencode((string)$b['filename']) ?>" class="btn btn-outline-secondary btn-sm">Download</a>
            <form method="post" class="d-inline" onsubmit="return confirm('Restore this snapshot? A safety backup of current data will be created first.');">
              <input type="hidden" name="_csrf" value="<?= e(csrf_token()) ?>" />
              <input type="hidden" name="filename" value="<?= e($b['filename']) ?>" />
              <button type="submit" name="action" value="restore" class="btn btn-outline-danger btn-sm">Restore</button>
            </form>
          </td>
        </tr>
      <?php endforeach; ?>
    </tbody>
  </table>
</div>
</body>
</html>
`,
};

export const gitignoreHostingerTemplate = `# Persistent runtime state, secrets, uploads, logs, and backups must NEVER be committed or overwritten on Git deploy
.env
.env.*
app/config/db.local.php
storage/*
!storage/logs/.gitkeep
!storage/backups/.gitkeep
!storage/exports/.gitkeep
public_html/uploads/*
!public_html/uploads/.gitkeep
*.sqlite
*.log
*.lock
*.bak
vendor/
node_modules/
.DS_Store
`;
