'use strict';

// Attachments, notifications, audit trail (append-only), settings, document sequences, idempotency, job runs.
const T = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci';

exports.up = [
  `CREATE TABLE attachments (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    entity_type VARCHAR(40) NOT NULL,
    entity_id INT UNSIGNED NOT NULL,
    original_name VARCHAR(200) NOT NULL,
    stored_name VARCHAR(80) NOT NULL,
    mime_type VARCHAR(80) NOT NULL,
    size_bytes INT UNSIGNED NOT NULL,
    uploaded_by INT UNSIGNED NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_attachments_stored (stored_name),
    KEY ix_attachments_entity (entity_type, entity_id),
    CONSTRAINT fk_attachments_user FOREIGN KEY (uploaded_by) REFERENCES users(id) ON DELETE RESTRICT
  ) ${T}`,
  `CREATE TABLE notifications (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    type VARCHAR(40) NOT NULL,
    severity ENUM('INFO','WARNING','CRITICAL') NOT NULL DEFAULT 'INFO',
    title VARCHAR(150) NOT NULL,
    message VARCHAR(500) NOT NULL,
    link VARCHAR(255) NULL,
    permission_code VARCHAR(60) NULL COMMENT 'Only users holding this permission see the notification',
    dedupe_key VARCHAR(150) NULL,
    resolved_at DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    active_dedupe_key VARCHAR(150) GENERATED ALWAYS AS (IF(resolved_at IS NULL, dedupe_key, NULL)) STORED,
    UNIQUE KEY uq_notifications_active (active_dedupe_key),
    KEY ix_notifications_created (created_at),
    KEY ix_notifications_type (type, resolved_at)
  ) ${T}`,
  `CREATE TABLE notification_reads (
    notification_id INT UNSIGNED NOT NULL,
    user_id INT UNSIGNED NOT NULL,
    read_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (notification_id, user_id),
    CONSTRAINT fk_notification_reads_n FOREIGN KEY (notification_id) REFERENCES notifications(id) ON DELETE CASCADE,
    CONSTRAINT fk_notification_reads_u FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ${T}`,
  `CREATE TABLE audit_logs (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id INT UNSIGNED NULL,
    username VARCHAR(60) NULL,
    action VARCHAR(60) NOT NULL,
    entity_type VARCHAR(40) NULL,
    entity_id VARCHAR(40) NULL,
    request_id VARCHAR(64) NULL,
    ip_address VARCHAR(45) NULL,
    before_data JSON NULL,
    after_data JSON NULL,
    reason VARCHAR(500) NULL,
    approved_by INT UNSIGNED NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    KEY ix_audit_logs_entity (entity_type, entity_id),
    KEY ix_audit_logs_user (user_id, created_at),
    KEY ix_audit_logs_action (action, created_at),
    KEY ix_audit_logs_created (created_at)
  ) ${T}`,
  // Append-only enforcement at the database layer (in addition to application permissions and the
  // least-privilege grants in scripts/sql/least-privilege.sql). A DBA can still drop these triggers.
  `CREATE TRIGGER trg_audit_logs_no_update BEFORE UPDATE ON audit_logs FOR EACH ROW
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'audit_logs is append-only'`,
  `CREATE TRIGGER trg_audit_logs_no_delete BEFORE DELETE ON audit_logs FOR EACH ROW
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'audit_logs is append-only'`,
  `CREATE TABLE system_settings (
    setting_key VARCHAR(80) NOT NULL PRIMARY KEY,
    setting_value TEXT NULL,
    value_type ENUM('string','number','boolean','enum','text') NOT NULL DEFAULT 'string',
    category VARCHAR(40) NOT NULL,
    label VARCHAR(120) NOT NULL,
    description VARCHAR(500) NULL,
    options VARCHAR(500) NULL COMMENT 'Comma-separated allowed values for enum settings',
    min_value DECIMAL(16,4) NULL,
    max_value DECIMAL(16,4) NULL,
    sort_order SMALLINT NOT NULL DEFAULT 0,
    updated_by INT UNSIGNED NULL,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY ix_system_settings_category (category, sort_order)
  ) ${T}`,
  `CREATE TABLE document_sequences (
    doc_type VARCHAR(20) NOT NULL,
    period_year SMALLINT UNSIGNED NOT NULL,
    next_value INT UNSIGNED NOT NULL DEFAULT 1,
    PRIMARY KEY (doc_type, period_year)
  ) ${T}`,
  `CREATE TABLE idempotency_records (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    idem_key VARCHAR(64) NOT NULL,
    user_id INT UNSIGNED NOT NULL,
    scope VARCHAR(120) NOT NULL,
    status ENUM('PROCESSING','COMPLETED','FAILED') NOT NULL DEFAULT 'PROCESSING',
    response_location VARCHAR(255) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_idempotency (user_id, idem_key),
    KEY ix_idempotency_created (created_at)
  ) ${T}`,
  `CREATE TABLE job_runs (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    job_name VARCHAR(60) NOT NULL,
    status ENUM('RUNNING','SUCCEEDED','FAILED') NOT NULL,
    started_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    finished_at DATETIME NULL,
    error_message VARCHAR(500) NULL,
    KEY ix_job_runs (job_name, started_at)
  ) ${T}`,
];

exports.down = [
  'DROP TABLE IF EXISTS job_runs',
  'DROP TABLE IF EXISTS idempotency_records',
  'DROP TABLE IF EXISTS document_sequences',
  'DROP TABLE IF EXISTS system_settings',
  'DROP TRIGGER IF EXISTS trg_audit_logs_no_delete',
  'DROP TRIGGER IF EXISTS trg_audit_logs_no_update',
  'DROP TABLE IF EXISTS audit_logs',
  'DROP TABLE IF EXISTS notification_reads',
  'DROP TABLE IF EXISTS notifications',
  'DROP TABLE IF EXISTS attachments',
];
