export const pathsPhpTemplate = `<?php
declare(strict_types=1);

define('CODILEARN_APP_ROOT', dirname(__DIR__, 2));

/**
 * Resolve persistent data directory OUTSIDE the Git-deployed folder when possible,
 * so Hostinger Git auto-deployments never overwrite uploads, logs, backups, lockfile, or DB credentials.
 */
function resolve_codilearn_data_dir(): string {
    $envDir = getenv('CODILEARN_DATA_DIR');
    if (is_string($envDir) && trim($envDir) !== '') {
        return rtrim(trim($envDir), '/');
    }
    $externalDir = dirname(CODILEARN_APP_ROOT) . '/codilearn_persistent_data';
    if (is_dir($externalDir) && is_writable($externalDir)) {
        return $externalDir;
    }
    if (@mkdir($externalDir, 0750, true) && is_writable($externalDir)) {
        return $externalDir;
    }
    return CODILEARN_APP_ROOT . '/storage';
}

define('CODILEARN_DATA_DIR', resolve_codilearn_data_dir());
define('CODILEARN_CONFIG_DIR', CODILEARN_DATA_DIR . '/config');
define('CODILEARN_DB_CONFIG_FILE', CODILEARN_CONFIG_DIR . '/db.local.php');
define('CODILEARN_LOCK_FILE', CODILEARN_DATA_DIR . '/installed.lock');
define('CODILEARN_UPLOADS_DIR', CODILEARN_DATA_DIR . '/uploads');
define('CODILEARN_LOGS_DIR', CODILEARN_DATA_DIR . '/logs');
define('CODILEARN_BACKUPS_DIR', CODILEARN_DATA_DIR . '/backups');

foreach ([CODILEARN_DATA_DIR, CODILEARN_CONFIG_DIR, CODILEARN_UPLOADS_DIR, CODILEARN_LOGS_DIR, CODILEARN_BACKUPS_DIR] as $dir) {
    if (!is_dir($dir)) {
        @mkdir($dir, 0750, true);
    }
}

// Protect storage folders if placed inside web root tree
$denyRule = "Require all denied\\nOptions -Indexes\\n";
foreach ([CODILEARN_DATA_DIR, CODILEARN_CONFIG_DIR, CODILEARN_BACKUPS_DIR, CODILEARN_LOGS_DIR] as $protDir) {
    $ht = $protDir . '/.htaccess';
    if (is_dir($protDir) && is_writable($protDir) && !file_exists($ht)) {
        @file_put_contents($ht, $denyRule);
    }
}
`;

export const installerServicePhpTemplate = `<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/config/paths.php';

class InstallerService {
    public static function isInstalled(): bool {
        if (!file_exists(CODILEARN_LOCK_FILE)) {
            return false;
        }
        $hasEnvDb = (string)(getenv('DB_NAME') ?: '') !== '' && (string)(getenv('DB_USER') ?: '') !== '';
        return $hasEnvDb || file_exists(CODILEARN_DB_CONFIG_FILE);
    }

    public static function checkRequirements(): array {
        $phpOk = version_compare(PHP_VERSION, '8.2.0', '>=');
        $requiredExtensions = ['pdo', 'pdo_mysql', 'mbstring', 'openssl', 'json', 'fileinfo', 'zip', 'ctype'];
        $extensions = [];
        $allExtOk = true;
        foreach ($requiredExtensions as $ext) {
            $loaded = extension_loaded($ext);
            if (!$loaded) {
                $allExtOk = false;
            }
            $extensions[] = ['name' => $ext, 'loaded' => $loaded];
        }

        $dirs = [
            ['label' => 'Persistent Data Directory', 'path' => CODILEARN_DATA_DIR],
            ['label' => 'Protected Config Directory', 'path' => CODILEARN_CONFIG_DIR],
            ['label' => 'Uploads Directory', 'path' => CODILEARN_UPLOADS_DIR],
            ['label' => 'Logs Directory', 'path' => CODILEARN_LOGS_DIR],
            ['label' => 'Backups Directory', 'path' => CODILEARN_BACKUPS_DIR],
        ];
        $permissions = [];
        $allPermsOk = true;
        foreach ($dirs as $d) {
            if (!is_dir($d['path'])) {
                @mkdir($d['path'], 0750, true);
            }
            $writable = is_dir($d['path']) && is_writable($d['path']);
            if (!$writable) {
                $allPermsOk = false;
            }
            $permissions[] = ['label' => $d['label'], 'writable' => $writable];
        }

        return [
            'phpVersion' => PHP_VERSION,
            'phpOk' => $phpOk,
            'extensions' => $extensions,
            'allExtensionsOk' => $allExtOk,
            'permissions' => $permissions,
            'allPermissionsOk' => $allPermsOk,
            'ready' => $phpOk && $allExtOk && $allPermsOk,
        ];
    }

    public static function connect(string $host, string $dbName, string $username, string $password): PDO {
        $host = trim($host) !== '' ? trim($host) : 'localhost';
        $dsn = "mysql:host={$host};dbname={$dbName};charset=utf8mb4";
        return new PDO($dsn, $username, $password, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
        ]);
    }

    public static function testDatabase(string $host, string $dbName, string $username, string $password): array {
        $pdo = self::connect($host, $dbName, $username, $password);
        $version = (string)$pdo->query('SELECT VERSION()')->fetchColumn();
        $tables = $pdo->query('SHOW TABLES')->fetchAll(PDO::FETCH_COLUMN);

        $existingData = false;
        $existingCounts = ['users' => 0, 'learners' => 0, 'batches' => 0];
        if (in_array('users', $tables, true)) {
            $existingCounts['users'] = (int)$pdo->query('SELECT COUNT(*) FROM users')->fetchColumn();
        }
        if (in_array('learners', $tables, true)) {
            $existingCounts['learners'] = (int)$pdo->query('SELECT COUNT(*) FROM learners')->fetchColumn();
        }
        if (in_array('batches', $tables, true)) {
            $existingCounts['batches'] = (int)$pdo->query('SELECT COUNT(*) FROM batches')->fetchColumn();
        }
        if ($existingCounts['users'] > 0 || $existingCounts['learners'] > 0 || $existingCounts['batches'] > 0) {
            $existingData = true;
        }

        return [
            'connected' => true,
            'serverVersion' => $version,
            'tableCount' => count($tables),
            'existingTables' => $tables,
            'existingData' => $existingData,
            'existingCounts' => $existingCounts,
        ];
    }

    public static function installSchemaAndDefaults(PDO $pdo, string $mode = 'fresh'): array {
        $schemaPath = CODILEARN_APP_ROOT . '/database/schema.sql';
        if (!file_exists($schemaPath)) {
            throw new RuntimeException('Schema file missing in database/schema.sql.');
        }

        $sql = (string)file_get_contents($schemaPath);
        $statements = array_filter(array_map('trim', preg_split('/;\s*\n/', $sql) ?: []));
        foreach ($statements as $stmt) {
            if ($stmt === '' || str_starts_with($stmt, '--')) {
                continue;
            }
            $pdo->exec($stmt);
        }

        // Seed default roles safely without overwriting existing roles
        $roles = [
            ['admin', 'Super Admin', 1, 'Full system and training operations access', '["*"]'],
            ['main_trainer', 'Main Trainer', 1, 'Manages assigned batches, sessions, topics, and attendance', '["batches:assigned","sessions:manage"]'],
            ['co_trainer', 'Co-Trainer', 1, 'Supports assigned batches and co-taught topics', '["batches:assigned","sessions:participate"]'],
            ['mentor', 'Mentor', 1, 'Tracks assigned learners and follow-up actions', '["learners:assigned","followups:manage"]'],
            ['student', 'Student / Learner', 1, 'Views own schedule, attendance, and syllabus progress', '["self:read"]'],
        ];
        $roleStmt = $pdo->prepare(
            "INSERT INTO user_roles (role_key, display_name, is_system, description, permissions_json)
             VALUES (?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE is_system = VALUES(is_system)"
        );
        foreach ($roles as $r) {
            $roleStmt->execute($r);
        }

        // Seed permissions catalog
        $modules = ['dashboard', 'trainers', 'batches', 'learners', 'courses', 'syllabus', 'sessions', 'attendance', 'progress', 'reports', 'settings'];
        $actions = [['view', 'View'], ['create', 'Create'], ['edit', 'Edit'], ['delete', 'Delete'], ['export', 'Export'], ['manage_assignments', 'Manage Assignments']];
        $permStmt = $pdo->prepare("INSERT IGNORE INTO permissions (module_key, action_key, label) VALUES (?, ?, ?)");
        foreach ($modules as $mod) {
            foreach ($actions as [$act, $lbl]) {
                $permStmt->execute([$mod, $act, $lbl . ' ' . $mod]);
            }
        }

        // Seed role_permissions only if empty (preserve customizations on recovery/migration)
        $rpCount = (int)$pdo->query('SELECT COUNT(*) FROM role_permissions')->fetchColumn();
        if ($rpCount === 0) {
            $allRoles = $pdo->query('SELECT id, role_key FROM user_roles')->fetchAll();
            $rpIns = $pdo->prepare(
                "INSERT IGNORE INTO role_permissions (role_id, module_key, can_view, can_create, can_edit, can_delete, can_export, can_manage_assignments, data_scope)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
            );
            foreach ($allRoles as $role) {
                $rid = (int)$role['id'];
                $rk = (string)$role['role_key'];
                foreach ($modules as $mod) {
                    if ($rk === 'admin') {
                        $rpIns->execute([$rid, $mod, 1, 1, 1, 1, 1, 1, 'full']);
                    } elseif ($rk === 'main_trainer') {
                        $allowWrite = in_array($mod, ['sessions', 'attendance', 'progress', 'syllabus', 'learners'], true) ? 1 : 0;
                        $scope = $mod === 'settings' ? 'none' : ($mod === 'courses' ? 'full' : ($mod === 'trainers' ? 'own' : 'assigned'));
                        $rpIns->execute([$rid, $mod, $mod === 'settings' ? 0 : 1, $allowWrite, $allowWrite, 0, $allowWrite, 0, $scope]);
                    } elseif ($rk === 'co_trainer') {
                        $allowEdit = in_array($mod, ['sessions', 'syllabus', 'progress'], true) ? 1 : 0;
                        $scope = $mod === 'settings' ? 'none' : ($mod === 'courses' ? 'full' : ($mod === 'trainers' ? 'own' : 'assigned'));
                        $rpIns->execute([$rid, $mod, $mod === 'settings' ? 0 : 1, 0, $allowEdit, 0, 0, 0, $scope]);
                    } elseif ($rk === 'mentor') {
                        $allowEdit = in_array($mod, ['progress', 'learners'], true) ? 1 : 0;
                        $scope = $mod === 'settings' ? 'none' : (in_array($mod, ['courses', 'syllabus'], true) ? 'full' : 'assigned');
                        $rpIns->execute([$rid, $mod, $mod === 'settings' ? 0 : 1, 0, $allowEdit, 0, $mod === 'reports' ? 1 : 0, 0, $scope]);
                    } else {
                        $scope = $mod === 'settings' || $mod === 'trainers' ? 'none' : (in_array($mod, ['courses', 'syllabus'], true) ? 'full' : 'own');
                        $view = $scope === 'none' ? 0 : 1;
                        $rpIns->execute([$rid, $mod, $view, 0, 0, 0, 0, 0, $scope]);
                    }
                }
            }
        }

        // Seed sidebar configuration only if empty
        $sbCount = (int)$pdo->query('SELECT COUNT(*) FROM sidebar_items')->fetchColumn();
        if ($sbCount === 0) {
            $sidebarRows = [
                ['dashboard', 'Dashboard', 'MAIN', 'dashboard', 'dashboard', 'LayoutDashboard', 1, '["admin","main_trainer","co_trainer","mentor","student"]'],
                ['trainers', 'Trainers', 'MAIN', 'trainers', 'trainers', 'UserCheck', 2, '["admin","main_trainer","co_trainer","mentor"]'],
                ['batches', 'Batches', 'MAIN', 'batches', 'batches', 'Layers', 3, '["admin","main_trainer","co_trainer","mentor","student"]'],
                ['learners', 'Learners', 'MAIN', 'learners', 'learners', 'GraduationCap', 4, '["admin","main_trainer","co_trainer","mentor","student"]'],
                ['courses', 'Courses', 'MAIN', 'courses', 'courses', 'BookOpen', 5, '["admin","main_trainer","co_trainer","mentor","student"]'],
                ['syllabus', 'Syllabus', 'MAIN', 'syllabus', 'syllabus', 'ListChecks', 6, '["admin","main_trainer","co_trainer","mentor","student"]'],
                ['sessions', 'Sessions', 'MAIN', 'sessions', 'sessions', 'CalendarDays', 7, '["admin","main_trainer","co_trainer","mentor","student"]'],
                ['attendance', 'Attendance', 'MAIN', 'attendance', 'attendance', 'CheckSquare', 8, '["admin","main_trainer","co_trainer","mentor","student"]'],
                ['reports', 'Reports', 'MAIN', 'reports', 'reports', 'BarChart3', 9, '["admin","main_trainer","co_trainer","mentor"]'],
                ['settings-users', 'User Management', 'SETTINGS', 'settings-users', 'settings', 'Users', 10, '["admin"]'],
                ['settings-access', 'Access Control', 'SETTINGS', 'settings-access', 'settings', 'ShieldCheck', 11, '["admin"]'],
                ['settings-sidebar', 'Sidebar Configuration', 'SETTINGS', 'settings-sidebar', 'settings', 'PanelLeft', 12, '["admin"]'],
                ['settings-app', 'Application Settings', 'SETTINGS', 'settings-app', 'settings', 'Settings', 13, '["admin"]'],
                ['settings-system', 'Installer & Migrations', 'SETTINGS', 'settings-system', 'settings', 'Database', 14, '["admin"]'],
            ];
            $sbStmt = $pdo->prepare(
                "INSERT IGNORE INTO sidebar_items (item_key, label, group_name, view_key, module_key, icon_name, sort_order, is_enabled, visible_roles_json, is_default)
                 VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, 1)"
            );
            foreach ($sidebarRows as $row) {
                $sbStmt->execute($row);
            }
        }

        // Seed baseline migrations idempotently
        $migStmt = $pdo->prepare(
            "INSERT IGNORE INTO schema_migrations (version, description, checksum, batch_no, is_destructive, reversible, status, applied_by)
             VALUES (?, ?, ?, 1, 0, 0, 'applied', 'installer')"
        );
        $migStmt->execute(['2026_12_01_001', 'Initial 29-table core training operations schema', 'sha256:init-001']);
        $migStmt->execute(['2026_12_15_002', 'RBAC module permissions and dynamic sidebar catalog', 'sha256:rbac-002']);
        $migStmt->execute(['2026_12_17_003', 'Non-destructive soft delete columns and trainer/session indexes', 'sha256:idx-003']);
        $migStmt->execute(['2026_12_18_004', 'Migration versioning and backup snapshot tracking tables', 'sha256:mig-004']);

        return ['mode' => $mode, 'tablesReady' => true];
    }

    public static function createSuperAdmin(PDO $pdo, string $fullName, string $email, string $username, string $password): int {
        $fullName = trim($fullName);
        $email = strtolower(trim($email));
        $username = strtolower(trim($username));
        if ($fullName === '' || !filter_var($email, FILTER_VALIDATE_EMAIL) || $username === '' || strlen($password) < 8) {
            throw new InvalidArgumentException('Valid name, email, username, and 8+ character password are required.');
        }

        $roleId = (int)$pdo->query("SELECT id FROM user_roles WHERE role_key = 'admin' LIMIT 1")->fetchColumn();
        if ($roleId <= 0) {
            throw new RuntimeException('Admin role was not initialized.');
        }

        $chk = $pdo->prepare("SELECT id FROM users WHERE email = ? OR username = ?");
        $chk->execute([$email, $username]);
        if ($chk->fetch()) {
            throw new RuntimeException('An account with this email or username already exists.');
        }

        $hash = password_hash($password, PASSWORD_DEFAULT);
        $ins = $pdo->prepare(
            "INSERT INTO users (email, username, password_hash, full_name, role_id, is_active) VALUES (?, ?, ?, ?, ?, 1)"
        );
        $ins->execute([$email, $username, $hash, $fullName, $roleId]);
        return (int)$pdo->lastInsertId();
    }

    public static function saveAppConfiguration(PDO $pdo, string $appName, string $appUrl, string $timeZone, string $defaultLanguage): void {
        $defaults = [
            'applicationName' => $appName,
            'instituteName' => $appName,
            'appUrl' => rtrim($appUrl, '/'),
            'timeZone' => $timeZone,
            'defaultLanguage' => $defaultLanguage,
            'attendanceThreshold' => 75,
            'lowProgressThreshold' => 50,
        ];
        $stmt = $pdo->prepare(
            "INSERT INTO application_settings (setting_key, setting_value_json) VALUES (?, ?)
             ON DUPLICATE KEY UPDATE setting_value_json = VALUES(setting_value_json)"
        );
        foreach ($defaults as $k => $v) {
            $stmt->execute([$k, json_encode($v, JSON_UNESCAPED_SLASHES)]);
        }
    }

    public static function writeProtectedConfigAndLock(array $dbCreds, array $appConfig): void {
        $host = var_export((string)$dbCreds['host'], true);
        $name = var_export((string)$dbCreds['name'], true);
        $user = var_export((string)$dbCreds['user'], true);
        $pass = var_export((string)$dbCreds['pass'], true);
        $appName = var_export((string)$appConfig['appName'], true);
        $appUrl = var_export(rtrim((string)$appConfig['appUrl'], '/'), true);
        $tz = var_export((string)$appConfig['timeZone'], true);
        $lang = var_export((string)$appConfig['defaultLanguage'], true);

        $phpConfig = "<?php\\n"
            . "declare(strict_types=1);\\n\\n"
            . "// Auto-generated by codiLearn Installer. Never commit this file to GitHub.\\n"
            . "return [\\n"
            . "    'db_host' => {$host},\\n"
            . "    'db_name' => {$name},\\n"
            . "    'db_user' => {$user},\\n"
            . "    'db_pass' => {$pass},\\n"
            . "    'app_name' => {$appName},\\n"
            . "    'app_url' => {$appUrl},\\n"
            . "    'timezone' => {$tz},\\n"
            . "    'default_language' => {$lang},\\n"
            . "];\\n";

        if (@file_put_contents(CODILEARN_DB_CONFIG_FILE, $phpConfig) === false) {
            throw new RuntimeException('Unable to write protected database configuration file.');
        }
        @chmod(CODILEARN_DB_CONFIG_FILE, 0640);

        $lockPayload = json_encode([
            'installed' => true,
            'version' => '2.0.0',
            'schemaVersion' => '2026_12_18_004',
            'installedAt' => gmdate('c'),
            'fingerprint' => hash('sha256', random_bytes(16)),
        ], JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES);

        if (@file_put_contents(CODILEARN_LOCK_FILE, (string)$lockPayload) === false) {
            throw new RuntimeException('Unable to write installation lock file.');
        }
        @chmod(CODILEARN_LOCK_FILE, 0640);
    }
}
`;
