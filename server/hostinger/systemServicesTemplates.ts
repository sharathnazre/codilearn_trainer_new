export const migrationServicePhpTemplate = `<?php
declare(strict_types=1);

class MigrationService {
    public static function catalog(): array {
        return [
            [
                'version' => '2026_12_01_001',
                'description' => 'Initial 29-table core training operations schema',
                'is_destructive' => false,
                'reversible' => false,
                'checksum' => 'sha256:init-001',
            ],
            [
                'version' => '2026_12_15_002',
                'description' => 'RBAC module permissions and dynamic sidebar catalog',
                'is_destructive' => false,
                'reversible' => false,
                'checksum' => 'sha256:rbac-002',
            ],
            [
                'version' => '2026_12_17_003',
                'description' => 'Non-destructive soft delete columns and trainer/session indexes',
                'is_destructive' => false,
                'reversible' => false,
                'checksum' => 'sha256:idx-003',
            ],
            [
                'version' => '2026_12_18_004',
                'description' => 'Migration versioning and backup snapshot tracking tables',
                'is_destructive' => false,
                'reversible' => false,
                'checksum' => 'sha256:mig-004',
            ],
            [
                'version' => '2026_12_18_005',
                'description' => 'Add courses.default_language metadata column and audit entity/date index',
                'is_destructive' => false,
                'reversible' => true,
                'checksum' => 'sha256:lang-idx-005',
            ],
        ];
    }

    public static function getStatus(PDO $pdo): array {
        $pdo->exec(
            "CREATE TABLE IF NOT EXISTS schema_migrations (
              id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
              version VARCHAR(60) NOT NULL UNIQUE,
              description VARCHAR(255) NOT NULL,
              checksum VARCHAR(120) NOT NULL,
              batch_no INT UNSIGNED NOT NULL DEFAULT 1,
              is_destructive TINYINT(1) NOT NULL DEFAULT 0,
              reversible TINYINT(1) NOT NULL DEFAULT 0,
              status ENUM('applied','failed','rolled_back') NOT NULL DEFAULT 'applied',
              error_message TEXT NULL,
              applied_by VARCHAR(150) NULL,
              applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
              rolled_back_at DATETIME NULL
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
        );

        $rows = $pdo->query("SELECT * FROM schema_migrations ORDER BY version ASC")->fetchAll();
        $map = [];
        foreach ($rows as $r) {
            $map[$r['version']] = $r;
        }

        $items = [];
        $currentVersion = '2026_12_18_004';
        $pendingCount = 0;
        $appliedCount = 0;
        $failedCount = 0;

        foreach (self::catalog() as $def) {
            $rec = $map[$def['version']] ?? null;
            $st = $rec ? (string)$rec['status'] : 'pending';
            if ($st === 'applied') {
                $appliedCount++;
                $currentVersion = $def['version'];
            } elseif ($st === 'failed') {
                $failedCount++;
            } else {
                $pendingCount++;
            }
            $items[] = [
                'version' => $def['version'],
                'description' => $def['description'],
                'is_destructive' => $def['is_destructive'],
                'reversible' => $def['reversible'],
                'status' => $st,
                'batch_no' => $rec['batch_no'] ?? null,
                'error_message' => $rec['error_message'] ?? '',
                'applied_at' => $rec['applied_at'] ?? null,
            ];
        }

        return [
            'currentSchemaVersion' => $currentVersion,
            'appliedCount' => $appliedCount,
            'pendingCount' => $pendingCount,
            'failedCount' => $failedCount,
            'migrations' => $items,
        ];
    }

    private static function columnExists(PDO $pdo, string $table, string $column): bool {
        $stmt = $pdo->prepare(
            "SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?"
        );
        $stmt->execute([$table, $column]);
        return (int)$stmt->fetchColumn() > 0;
    }

    private static function indexExists(PDO $pdo, string $table, string $indexName): bool {
        $stmt = $pdo->prepare(
            "SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?"
        );
        $stmt->execute([$table, $indexName]);
        return (int)$stmt->fetchColumn() > 0;
    }

    public static function applyPending(PDO $pdo, string $actor, bool $approveDestructive = false): array {
        $status = self::getStatus($pdo);
        $pending = array_filter($status['migrations'], fn($m) => $m['status'] !== 'applied');
        if (empty($pending)) {
            return ['applied' => [], 'message' => 'Schema is already up to date.'];
        }

        foreach ($pending as $m) {
            if (!empty($m['is_destructive']) && !$approveDestructive) {
                throw new RuntimeException('Destructive migrations require a verified backup and administrator approval.');
            }
        }

        $nextBatch = (int)$pdo->query("SELECT COALESCE(MAX(batch_no), 0) FROM schema_migrations")->fetchColumn() + 1;
        $applied = [];

        foreach ($pending as $m) {
            $ver = $m['version'];
            try {
                if ($ver === '2026_12_18_005') {
                    if (!self::columnExists($pdo, 'courses', 'default_language')) {
                        $pdo->exec("ALTER TABLE courses ADD COLUMN default_language VARCHAR(60) NOT NULL DEFAULT 'English'");
                    }
                    if (!self::indexExists($pdo, 'audit_logs', 'idx_audit_entity_created')) {
                        $pdo->exec("CREATE INDEX idx_audit_entity_created ON audit_logs (entity_type, created_at)");
                    }
                }

                $ins = $pdo->prepare(
                    "INSERT INTO schema_migrations (version, description, checksum, batch_no, is_destructive, reversible, status, error_message, applied_by, applied_at, rolled_back_at)
                     VALUES (?, ?, ?, ?, ?, ?, 'applied', '', ?, NOW(), NULL)
                     ON DUPLICATE KEY UPDATE
                       batch_no = VALUES(batch_no),
                       status = 'applied',
                       error_message = '',
                       applied_by = VALUES(applied_by),
                       applied_at = NOW(),
                       rolled_back_at = NULL"
                );
                $ins->execute([
                    $ver,
                    $m['description'],
                    'sha256:' . $ver,
                    $nextBatch,
                    !empty($m['is_destructive']) ? 1 : 0,
                    !empty($m['reversible']) ? 1 : 0,
                    $actor,
                ]);
                $applied[] = $ver;
            } catch (Throwable $e) {
                $errStmt = $pdo->prepare(
                    "INSERT INTO schema_migrations (version, description, checksum, batch_no, is_destructive, reversible, status, error_message, applied_by)
                     VALUES (?, ?, ?, ?, ?, ?, 'failed', ?, ?)
                     ON DUPLICATE KEY UPDATE status = 'failed', error_message = VALUES(error_message)"
                );
                $errStmt->execute([$ver, $m['description'], 'sha256:' . $ver, $nextBatch, 0, 0, $e->getMessage(), $actor]);
                throw new RuntimeException('Migration ' . $ver . ' failed safely: ' . $e->getMessage());
            }
        }

        return ['applied' => $applied, 'message' => 'Applied ' . count($applied) . ' migration(s).'];
    }

    public static function rollback(PDO $pdo, string $version, string $actor): void {
        if ($version !== '2026_12_18_005') {
            throw new RuntimeException('Only reversible non-destructive migrations can be rolled back.');
        }
        if (self::indexExists($pdo, 'audit_logs', 'idx_audit_entity_created')) {
            $pdo->exec("DROP INDEX idx_audit_entity_created ON audit_logs");
        }
        $stmt = $pdo->prepare("UPDATE schema_migrations SET status = 'rolled_back', rolled_back_at = NOW(), applied_by = ? WHERE version = ?");
        $stmt->execute([$actor, $version]);
    }
}
`;

export const diagnosticsAndBackupServicePhpTemplate = `<?php
declare(strict_types=1);

class DiagnosticsService {
    public static function run(?PDO $pdo): array {
        $req = InstallerService::checkRequirements();
        $dbOk = $pdo instanceof PDO;
        $dbVersion = $dbOk ? (string)$pdo->query('SELECT VERSION()')->fetchColumn() : 'Not connected';
        $schemaVersion = 'Unknown';
        $migSummary = 'Unavailable';
        if ($dbOk) {
            $mig = MigrationService::getStatus($pdo);
            $schemaVersion = $mig['currentSchemaVersion'];
            $migSummary = "{$mig['appliedCount']} applied, {$mig['pendingCount']} pending";
        }
        $isHttps = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') || ((int)($_SERVER['SERVER_PORT'] ?? 0) === 443);

        return [
            ['label' => 'PHP Version (>= 8.2)', 'status' => $req['phpOk'] ? 'pass' : 'fail', 'detail' => $req['phpVersion'], 'solution' => 'Select PHP 8.2 or 8.3 in Hostinger hPanel.'],
            ['label' => 'Database Connection (PDO MySQL)', 'status' => $dbOk ? 'pass' : 'fail', 'detail' => $dbVersion, 'solution' => 'Verify DB credentials in protected db.local.php or environment variables.'],
            ['label' => 'Database Schema Version', 'status' => $dbOk ? 'pass' : 'fail', 'detail' => $schemaVersion . ' (' . $migSummary . ')', 'solution' => 'Open Migrations to apply pending updates cleanly.'],
            ['label' => 'Required PHP Extensions', 'status' => $req['allExtensionsOk'] ? 'pass' : 'fail', 'detail' => $req['allExtensionsOk'] ? 'All 8 extensions loaded' : 'Missing required extensions', 'solution' => 'Enable pdo_mysql, mbstring, openssl, zip, fileinfo in PHP Extensions.'],
            ['label' => 'Upload Directory Permissions', 'status' => is_writable(CODILEARN_UPLOADS_DIR) ? 'pass' : 'fail', 'detail' => CODILEARN_UPLOADS_DIR, 'solution' => 'Set directory permissions to 755.'],
            ['label' => 'Storage Directory Permissions', 'status' => is_writable(CODILEARN_DATA_DIR) ? 'pass' : 'fail', 'detail' => CODILEARN_DATA_DIR, 'solution' => 'Set persistent data directory permissions to 750/755.'],
            ['label' => 'Application URL', 'status' => str_starts_with(APP_URL, 'http') ? 'pass' : 'warn', 'detail' => APP_URL, 'solution' => 'Set APP_URL to https://trainer.codilearn.com.'],
            ['label' => 'HTTPS Protocol', 'status' => $isHttps ? 'pass' : 'warn', 'detail' => $isHttps ? 'HTTPS Active' : 'HTTP detected', 'solution' => 'Enable Force HTTPS in Hostinger SSL settings.'],
            ['label' => 'API Connectivity', 'status' => $dbOk ? 'pass' : 'warn', 'detail' => '/?route=api-health ready', 'solution' => 'Check Apache mod_rewrite .htaccess rules.'],
            ['label' => 'Installation Lock Status', 'status' => InstallerService::isInstalled() ? 'pass' : 'warn', 'detail' => InstallerService::isInstalled() ? 'Locked (installed.lock present)' : 'Unlocked', 'solution' => 'Complete /install/ to lock installer routes.'],
        ];
    }
}

class BackupService {
    private const TABLES = [
        'user_roles', 'users', 'permissions', 'role_permissions', 'user_permissions', 'sidebar_items',
        'trainers', 'mentors', 'courses', 'course_versions', 'course_modules', 'course_topics',
        'batches', 'learners', 'batch_students', 'class_sessions', 'session_topics', 'attendance',
        'student_topic_progress', 'student_missed_topics', 'assignments', 'assignment_submissions',
        'assessments', 'assessment_results', 'mentor_followups', 'study_materials', 'notifications',
        'application_settings', 'learner_documents', 'learner_remarks', 'schema_migrations'
    ];

    public static function createSnapshot(PDO $pdo, string $actor, string $type = 'manual'): array {
        $filename = 'codilearn-backup-' . gmdate('Ymd-His') . '-' . bin2hex(random_bytes(2)) . '.json';
        $target = CODILEARN_BACKUPS_DIR . '/' . $filename;
        $tables = [];
        $summary = [];
        foreach (self::TABLES as $tbl) {
            try {
                $rows = $pdo->query("SELECT * FROM \`{$tbl}\`")->fetchAll();
                $tables[$tbl] = $rows;
                $summary[$tbl] = count($rows);
            } catch (Throwable) {
                $tables[$tbl] = [];
                $summary[$tbl] = 0;
            }
        }
        $mig = MigrationService::getStatus($pdo);
        $json = (string)json_encode([
            'app' => APP_NAME,
            'schemaVersion' => $mig['currentSchemaVersion'],
            'createdBy' => $actor,
            'createdAt' => gmdate('c'),
            'tables' => $tables,
        ], JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES);

        file_put_contents($target, $json);
        @chmod($target, 0640);
        $size = strlen($json);

        $stmt = $pdo->prepare(
            "INSERT INTO backup_snapshots (filename, backup_type, schema_version, size_bytes, record_summary_json, created_by)
             VALUES (?, ?, ?, ?, ?, ?)"
        );
        $stmt->execute([$filename, $type, $mig['currentSchemaVersion'], $size, json_encode($summary), $actor]);

        return ['filename' => $filename, 'size_bytes' => $size];
    }

    public static function listSnapshots(PDO $pdo): array {
        return $pdo->query("SELECT * FROM backup_snapshots ORDER BY created_at DESC LIMIT 50")->fetchAll();
    }

    public static function resolveBackupPath(string $filename): string {
        $safe = basename($filename);
        $base = realpath(CODILEARN_BACKUPS_DIR);
        $full = realpath(CODILEARN_BACKUPS_DIR . '/' . $safe);
        if (!$base || !$full || !str_starts_with($full, $base . DIRECTORY_SEPARATOR)) {
            throw new RuntimeException('Backup file not found.');
        }
        return $full;
    }

    public static function restoreSnapshot(PDO $pdo, string $filename, string $actor): array {
        $path = self::resolveBackupPath($filename);
        $data = json_decode((string)file_get_contents($path), true);
        if (!is_array($data) || empty($data['tables']) || !is_array($data['tables'])) {
            throw new RuntimeException('Invalid backup snapshot file.');
        }

        $safety = self::createSnapshot($pdo, $actor, 'pre_restore');
        $pdo->exec('SET FOREIGN_KEY_CHECKS = 0');
        try {
            $pdo->beginTransaction();
            foreach (array_reverse(self::TABLES) as $tbl) {
                if (isset($data['tables'][$tbl]) && is_array($data['tables'][$tbl])) {
                    $pdo->exec("DELETE FROM \`{$tbl}\`");
                }
            }
            foreach (self::TABLES as $tbl) {
                $rows = $data['tables'][$tbl] ?? [];
                if (!is_array($rows) || empty($rows)) {
                    continue;
                }
                $cols = array_keys($rows[0]);
                $colSql = implode(', ', array_map(fn($c) => "\`" . preg_replace('/[^a-zA-Z0-9_]/', '', (string)$c) . "\`", $cols));
                $placeholders = implode(', ', array_fill(0, count($cols), '?'));
                $ins = $pdo->prepare("INSERT INTO \`{$tbl}\` ({$colSql}) VALUES ({$placeholders})");
                foreach ($rows as $r) {
                    $ins->execute(array_values($r));
                }
            }
            $pdo->commit();
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        } finally {
            $pdo->exec('SET FOREIGN_KEY_CHECKS = 1');
        }
        return ['restored' => basename($path), 'safety_backup' => $safety['filename']];
    }
}
`;
