-- =====================================================================================================
-- RiceMill Pro: complete database (schema + required reference data). For MySQL 8.0+ / MySQL Workbench.
--
-- Contains: all tables, keys, CHECK constraints, triggers, and the reference data the app needs to run
-- (roles, permissions, role permissions, units, product/expense categories, system settings, and the
-- schema_migrations records so "npm run migrate" sees the database as up to date).
-- Contains NO users and NO business data.
--
-- HOW TO RUN (MySQL Workbench):
--   1. Connect as root (or another admin), File > Open SQL Script > this file.
--   2. Execute the whole script (lightning-bolt icon, Ctrl+Shift+Enter).
--      WARNING: it DROPS and recreates every RiceMill Pro table in `ricemill_pro`. Back up first if it has data.
--   3. Optional: run section 3 at the bottom to create the app users and grants (edit the passwords first).
--   4. Set DB_* / MIGRATION_DB_* and ADMIN_* in .env, then "npm start". The first Super Admin is created
--      automatically from ADMIN_USERNAME / ADMIN_PASSWORD at startup.
--
-- Generated from the migrations (src/database/migrations are the source of truth).
-- =====================================================================================================

-- ---------------------------------------------------------------------------------------------------
-- 1. Database and schema
-- ---------------------------------------------------------------------------------------------------
--

/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!50503 SET NAMES utf8mb4 */;
/*!40103 SET @OLD_TIME_ZONE=@@TIME_ZONE */;
/*!40103 SET TIME_ZONE='+00:00' */;
/*!40014 SET @OLD_UNIQUE_CHECKS=@@UNIQUE_CHECKS, UNIQUE_CHECKS=0 */;
/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;
/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;
/*!40111 SET @OLD_SQL_NOTES=@@SQL_NOTES, SQL_NOTES=0 */;

--
-- Current Database: `ricemill_pro`
--

CREATE DATABASE /*!32312 IF NOT EXISTS*/ `ricemill_pro` /*!40100 DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci */ /*!80016 DEFAULT ENCRYPTION='N' */;

USE `ricemill_pro`;

--
-- Table structure for table `attachments`
--

DROP TABLE IF EXISTS `attachments`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `attachments` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `entity_type` varchar(40) NOT NULL,
  `entity_id` int unsigned NOT NULL,
  `original_name` varchar(200) NOT NULL,
  `stored_name` varchar(80) NOT NULL,
  `mime_type` varchar(80) NOT NULL,
  `size_bytes` int unsigned NOT NULL,
  `uploaded_by` int unsigned NOT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_attachments_stored` (`stored_name`),
  KEY `ix_attachments_entity` (`entity_type`,`entity_id`),
  KEY `fk_attachments_user` (`uploaded_by`),
  CONSTRAINT `fk_attachments_user` FOREIGN KEY (`uploaded_by`) REFERENCES `users` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `audit_logs`
--

DROP TABLE IF EXISTS `audit_logs`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `audit_logs` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` int unsigned DEFAULT NULL,
  `username` varchar(60) DEFAULT NULL,
  `action` varchar(60) NOT NULL,
  `entity_type` varchar(40) DEFAULT NULL,
  `entity_id` varchar(40) DEFAULT NULL,
  `request_id` varchar(64) DEFAULT NULL,
  `ip_address` varchar(45) DEFAULT NULL,
  `before_data` json DEFAULT NULL,
  `after_data` json DEFAULT NULL,
  `reason` varchar(500) DEFAULT NULL,
  `approved_by` int unsigned DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `ix_audit_logs_entity` (`entity_type`,`entity_id`),
  KEY `ix_audit_logs_user` (`user_id`,`created_at`),
  KEY `ix_audit_logs_action` (`action`,`created_at`),
  KEY `ix_audit_logs_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!50003 SET @saved_cs_client      = @@character_set_client */ ;
/*!50003 SET @saved_cs_results     = @@character_set_results */ ;
/*!50003 SET @saved_col_connection = @@collation_connection */ ;
/*!50003 SET character_set_client  = utf8mb4 */ ;
/*!50003 SET character_set_results = utf8mb4 */ ;
/*!50003 SET collation_connection  = utf8mb4_general_ci */ ;
/*!50003 SET @saved_sql_mode       = @@sql_mode */ ;
/*!50003 SET sql_mode              = 'IGNORE_SPACE,ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION' */ ;
DELIMITER ;;
/*!50003 CREATE*/ /*!50003 TRIGGER `trg_audit_logs_no_update` BEFORE UPDATE ON `audit_logs` FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'audit_logs is append-only' */;;
DELIMITER ;
/*!50003 SET sql_mode              = @saved_sql_mode */ ;
/*!50003 SET character_set_client  = @saved_cs_client */ ;
/*!50003 SET character_set_results = @saved_cs_results */ ;
/*!50003 SET collation_connection  = @saved_col_connection */ ;
/*!50003 SET @saved_cs_client      = @@character_set_client */ ;
/*!50003 SET @saved_cs_results     = @@character_set_results */ ;
/*!50003 SET @saved_col_connection = @@collation_connection */ ;
/*!50003 SET character_set_client  = utf8mb4 */ ;
/*!50003 SET character_set_results = utf8mb4 */ ;
/*!50003 SET collation_connection  = utf8mb4_general_ci */ ;
/*!50003 SET @saved_sql_mode       = @@sql_mode */ ;
/*!50003 SET sql_mode              = 'IGNORE_SPACE,ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION' */ ;
DELIMITER ;;
/*!50003 CREATE*/ /*!50003 TRIGGER `trg_audit_logs_no_delete` BEFORE DELETE ON `audit_logs` FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'audit_logs is append-only' */;;
DELIMITER ;
/*!50003 SET sql_mode              = @saved_sql_mode */ ;
/*!50003 SET character_set_client  = @saved_cs_client */ ;
/*!50003 SET character_set_results = @saved_cs_results */ ;
/*!50003 SET collation_connection  = @saved_col_connection */ ;

--
-- Table structure for table `customers`
--

DROP TABLE IF EXISTS `customers`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `customers` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `code` varchar(20) NOT NULL,
  `name` varchar(150) NOT NULL,
  `customer_type` enum('WALK_IN','RETAIL','WHOLESALE','DISTRIBUTOR','INSTITUTIONAL') NOT NULL DEFAULT 'RETAIL',
  `contact_person` varchar(100) DEFAULT NULL,
  `phone` varchar(30) DEFAULT NULL,
  `email` varchar(150) DEFAULT NULL,
  `address` varchar(255) DEFAULT NULL,
  `tin` varchar(20) DEFAULT NULL,
  `payment_terms_days` smallint unsigned NOT NULL DEFAULT '0',
  `credit_limit` decimal(16,2) DEFAULT NULL,
  `credit_balance` decimal(16,2) NOT NULL DEFAULT '0.00',
  `status` enum('ACTIVE','INACTIVE','BLOCKED') NOT NULL DEFAULT 'ACTIVE',
  `notes` varchar(500) DEFAULT NULL,
  `archived_at` datetime DEFAULT NULL,
  `created_by` int unsigned DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_customers_code` (`code`),
  KEY `ix_customers_name` (`name`),
  KEY `ix_customers_status` (`status`),
  KEY `fk_customers_created_by` (`created_by`),
  CONSTRAINT `fk_customers_created_by` FOREIGN KEY (`created_by`) REFERENCES `users` (`id`) ON DELETE SET NULL,
  CONSTRAINT `chk_customers_credit_balance` CHECK ((`credit_balance` >= 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `deliveries`
--

DROP TABLE IF EXISTS `deliveries`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `deliveries` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `delivery_no` varchar(30) NOT NULL,
  `sales_order_id` int unsigned NOT NULL,
  `warehouse_id` int unsigned NOT NULL,
  `delivery_date` date NOT NULL,
  `status` enum('DISPATCHED','DELIVERED') NOT NULL DEFAULT 'DISPATCHED',
  `driver_name` varchar(100) DEFAULT NULL,
  `vehicle_plate` varchar(20) DEFAULT NULL,
  `delivery_address` varchar(255) DEFAULT NULL,
  `received_by_name` varchar(100) DEFAULT NULL,
  `delivered_at` datetime DEFAULT NULL,
  `total_cost` decimal(16,2) NOT NULL DEFAULT '0.00' COMMENT 'Cost of goods dispatched (weighted average)',
  `notes` varchar(255) DEFAULT NULL,
  `created_by` int unsigned NOT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_deliveries_no` (`delivery_no`),
  KEY `ix_deliveries_so` (`sales_order_id`),
  KEY `ix_deliveries_date` (`delivery_date`),
  KEY `ix_deliveries_status` (`status`),
  KEY `fk_deliveries_wh` (`warehouse_id`),
  KEY `fk_deliveries_user` (`created_by`),
  CONSTRAINT `fk_deliveries_so` FOREIGN KEY (`sales_order_id`) REFERENCES `sales_orders` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_deliveries_user` FOREIGN KEY (`created_by`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_deliveries_wh` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `delivery_items`
--

DROP TABLE IF EXISTS `delivery_items`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `delivery_items` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `delivery_id` int unsigned NOT NULL,
  `sales_order_item_id` int unsigned NOT NULL,
  `product_id` int unsigned NOT NULL,
  `batch_id` int unsigned NOT NULL,
  `quantity_base` decimal(16,3) NOT NULL,
  `unit_cost` decimal(16,6) NOT NULL,
  `total_cost` decimal(16,2) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `ix_delivery_items_delivery` (`delivery_id`),
  KEY `ix_delivery_items_soi` (`sales_order_item_id`),
  KEY `fk_delivery_items_product` (`product_id`),
  KEY `fk_delivery_items_batch` (`batch_id`),
  CONSTRAINT `fk_delivery_items_batch` FOREIGN KEY (`batch_id`) REFERENCES `inventory_batches` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_delivery_items_delivery` FOREIGN KEY (`delivery_id`) REFERENCES `deliveries` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_delivery_items_product` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_delivery_items_soi` FOREIGN KEY (`sales_order_item_id`) REFERENCES `sales_order_items` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `chk_delivery_items` CHECK ((`quantity_base` > 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `document_sequences`
--

DROP TABLE IF EXISTS `document_sequences`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `document_sequences` (
  `doc_type` varchar(20) NOT NULL,
  `period_year` smallint unsigned NOT NULL,
  `next_value` int unsigned NOT NULL DEFAULT '1',
  PRIMARY KEY (`doc_type`,`period_year`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `expense_approvals`
--

DROP TABLE IF EXISTS `expense_approvals`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `expense_approvals` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `expense_id` int unsigned NOT NULL,
  `decision` enum('SUBMITTED','APPROVED','REJECTED','AUTO_APPROVED','CANCELLED') NOT NULL,
  `decided_by` int unsigned NOT NULL,
  `comments` varchar(255) DEFAULT NULL,
  `decided_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `ix_expense_approvals_expense` (`expense_id`),
  KEY `fk_expense_approvals_user` (`decided_by`),
  CONSTRAINT `fk_expense_approvals_expense` FOREIGN KEY (`expense_id`) REFERENCES `expenses` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_expense_approvals_user` FOREIGN KEY (`decided_by`) REFERENCES `users` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `expense_categories`
--

DROP TABLE IF EXISTS `expense_categories`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `expense_categories` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `code` varchar(30) NOT NULL,
  `name` varchar(80) NOT NULL,
  `is_production_cost` tinyint(1) NOT NULL DEFAULT '0',
  `is_active` tinyint(1) NOT NULL DEFAULT '1',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_expense_categories_code` (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `expenses`
--

DROP TABLE IF EXISTS `expenses`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `expenses` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `voucher_no` varchar(30) NOT NULL,
  `expense_date` date NOT NULL,
  `category_id` int unsigned NOT NULL,
  `description` varchar(255) NOT NULL,
  `payee` varchar(150) NOT NULL,
  `amount` decimal(16,2) NOT NULL,
  `payment_method` enum('CASH','BANK_TRANSFER','CHECK','GCASH','MAYA','OTHER') NOT NULL DEFAULT 'CASH',
  `reference_no` varchar(60) DEFAULT NULL,
  `status` enum('DRAFT','PENDING_APPROVAL','APPROVED','REJECTED','PAID','CANCELLED') NOT NULL DEFAULT 'DRAFT',
  `prepared_by` int unsigned NOT NULL,
  `approved_by` int unsigned DEFAULT NULL,
  `approved_at` datetime DEFAULT NULL,
  `paid_by` int unsigned DEFAULT NULL,
  `paid_at` datetime DEFAULT NULL,
  `payment_id` int unsigned DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_expenses_voucher` (`voucher_no`),
  KEY `ix_expenses_date` (`expense_date`),
  KEY `ix_expenses_status` (`status`),
  KEY `ix_expenses_category` (`category_id`,`expense_date`),
  KEY `fk_expenses_prepared` (`prepared_by`),
  KEY `fk_expenses_approved` (`approved_by`),
  KEY `fk_expenses_paid` (`paid_by`),
  KEY `fk_expenses_payment` (`payment_id`),
  CONSTRAINT `fk_expenses_approved` FOREIGN KEY (`approved_by`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_expenses_category` FOREIGN KEY (`category_id`) REFERENCES `expense_categories` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_expenses_paid` FOREIGN KEY (`paid_by`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_expenses_payment` FOREIGN KEY (`payment_id`) REFERENCES `payments` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_expenses_prepared` FOREIGN KEY (`prepared_by`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `chk_expenses_amount` CHECK ((`amount` > 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `goods_receipt_items`
--

DROP TABLE IF EXISTS `goods_receipt_items`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `goods_receipt_items` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `goods_receipt_id` int unsigned NOT NULL,
  `purchase_order_item_id` int unsigned DEFAULT NULL,
  `product_id` int unsigned NOT NULL,
  `sacks` int unsigned DEFAULT NULL,
  `gross_kg` decimal(16,3) NOT NULL,
  `tare_kg` decimal(16,3) NOT NULL DEFAULT '0.000',
  `net_kg` decimal(16,3) NOT NULL,
  `moisture_pct` decimal(6,3) DEFAULT NULL,
  `impurity_pct` decimal(6,3) DEFAULT NULL,
  `moisture_deduction_kg` decimal(16,3) NOT NULL DEFAULT '0.000',
  `impurity_deduction_kg` decimal(16,3) NOT NULL DEFAULT '0.000',
  `rejected_kg` decimal(16,3) NOT NULL DEFAULT '0.000',
  `rejection_reason` varchar(255) DEFAULT NULL,
  `accepted_kg` decimal(16,3) NOT NULL,
  `price_per_kg` decimal(14,4) NOT NULL,
  `amount` decimal(16,2) NOT NULL,
  `batch_id` int unsigned DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `ix_gr_items_gr` (`goods_receipt_id`),
  KEY `ix_gr_items_po_item` (`purchase_order_item_id`),
  KEY `fk_gr_items_product` (`product_id`),
  KEY `fk_gr_items_batch` (`batch_id`),
  CONSTRAINT `fk_gr_items_batch` FOREIGN KEY (`batch_id`) REFERENCES `inventory_batches` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_gr_items_gr` FOREIGN KEY (`goods_receipt_id`) REFERENCES `goods_receipts` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_gr_items_po_item` FOREIGN KEY (`purchase_order_item_id`) REFERENCES `purchase_order_items` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_gr_items_product` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `chk_gr_items` CHECK (((`gross_kg` > 0) and (`tare_kg` >= 0) and (`net_kg` > 0) and (`accepted_kg` >= 0) and (`rejected_kg` >= 0) and (`price_per_kg` >= 0)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `goods_receipts`
--

DROP TABLE IF EXISTS `goods_receipts`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `goods_receipts` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `receipt_no` varchar(30) NOT NULL,
  `purchase_order_id` int unsigned DEFAULT NULL,
  `supplier_id` int unsigned NOT NULL,
  `warehouse_id` int unsigned NOT NULL,
  `receipt_date` date NOT NULL,
  `vehicle_plate` varchar(20) DEFAULT NULL,
  `driver_name` varchar(100) DEFAULT NULL,
  `delivery_ref` varchar(50) DEFAULT NULL,
  `status` enum('DRAFT','CONFIRMED','CANCELLED') NOT NULL DEFAULT 'DRAFT',
  `total_gross_kg` decimal(16,3) NOT NULL DEFAULT '0.000',
  `total_net_kg` decimal(16,3) NOT NULL DEFAULT '0.000',
  `total_deduction_kg` decimal(16,3) NOT NULL DEFAULT '0.000',
  `total_rejected_kg` decimal(16,3) NOT NULL DEFAULT '0.000',
  `total_accepted_kg` decimal(16,3) NOT NULL DEFAULT '0.000',
  `total_amount` decimal(16,2) NOT NULL DEFAULT '0.00',
  `rules_snapshot` json DEFAULT NULL COMMENT 'Deduction rules applied when the receipt was calculated',
  `notes` varchar(500) DEFAULT NULL,
  `confirmed_by` int unsigned DEFAULT NULL,
  `confirmed_at` datetime DEFAULT NULL,
  `cancelled_reason` varchar(255) DEFAULT NULL,
  `created_by` int unsigned NOT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_goods_receipts_no` (`receipt_no`),
  KEY `ix_goods_receipts_po` (`purchase_order_id`),
  KEY `ix_goods_receipts_supplier` (`supplier_id`,`receipt_date`),
  KEY `ix_goods_receipts_date` (`receipt_date`),
  KEY `ix_goods_receipts_status` (`status`),
  KEY `fk_goods_receipts_wh` (`warehouse_id`),
  KEY `fk_goods_receipts_created` (`created_by`),
  KEY `fk_goods_receipts_confirmed` (`confirmed_by`),
  CONSTRAINT `fk_goods_receipts_confirmed` FOREIGN KEY (`confirmed_by`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_goods_receipts_created` FOREIGN KEY (`created_by`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_goods_receipts_po` FOREIGN KEY (`purchase_order_id`) REFERENCES `purchase_orders` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_goods_receipts_supplier` FOREIGN KEY (`supplier_id`) REFERENCES `suppliers` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_goods_receipts_wh` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `idempotency_records`
--

DROP TABLE IF EXISTS `idempotency_records`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `idempotency_records` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `idem_key` varchar(64) NOT NULL,
  `user_id` int unsigned NOT NULL,
  `scope` varchar(120) NOT NULL,
  `status` enum('PROCESSING','COMPLETED','FAILED') NOT NULL DEFAULT 'PROCESSING',
  `response_location` varchar(255) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_idempotency` (`user_id`,`idem_key`),
  KEY `ix_idempotency_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `inventory_balances`
--

DROP TABLE IF EXISTS `inventory_balances`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `inventory_balances` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `product_id` int unsigned NOT NULL,
  `warehouse_id` int unsigned NOT NULL,
  `batch_id` int unsigned NOT NULL,
  `location_id` int unsigned DEFAULT NULL,
  `quantity` decimal(16,3) NOT NULL DEFAULT '0.000',
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_inventory_balances` (`warehouse_id`,`batch_id`),
  KEY `ix_inventory_balances_product` (`product_id`,`warehouse_id`),
  KEY `fk_inventory_balances_batch` (`batch_id`),
  KEY `fk_inventory_balances_loc` (`location_id`),
  CONSTRAINT `fk_inventory_balances_batch` FOREIGN KEY (`batch_id`) REFERENCES `inventory_batches` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_inventory_balances_loc` FOREIGN KEY (`location_id`) REFERENCES `warehouse_locations` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_inventory_balances_product` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_inventory_balances_wh` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `chk_inventory_balances_nonnegative` CHECK ((`quantity` >= 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `inventory_batches`
--

DROP TABLE IF EXISTS `inventory_batches`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `inventory_batches` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `batch_no` varchar(40) NOT NULL,
  `product_id` int unsigned NOT NULL,
  `source_type` enum('RECEIPT','PRODUCTION','ADJUSTMENT','OPENING','RETURN','COUNT') NOT NULL,
  `source_ref` varchar(40) DEFAULT NULL,
  `supplier_id` int unsigned DEFAULT NULL,
  `received_date` date NOT NULL,
  `moisture_pct` decimal(6,3) DEFAULT NULL,
  `quality_grade` varchar(40) DEFAULT NULL,
  `inspection_date` date DEFAULT NULL,
  `expiry_date` date DEFAULT NULL,
  `unit_cost` decimal(16,6) NOT NULL DEFAULT '0.000000',
  `notes` varchar(255) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_inventory_batches_no` (`batch_no`),
  KEY `ix_inventory_batches_product` (`product_id`,`received_date`),
  KEY `ix_inventory_batches_expiry` (`expiry_date`),
  KEY `fk_inventory_batches_supplier` (`supplier_id`),
  CONSTRAINT `fk_inventory_batches_product` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_inventory_batches_supplier` FOREIGN KEY (`supplier_id`) REFERENCES `suppliers` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `inventory_movements`
--

DROP TABLE IF EXISTS `inventory_movements`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `inventory_movements` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `product_id` int unsigned NOT NULL,
  `warehouse_id` int unsigned NOT NULL,
  `batch_id` int unsigned NOT NULL,
  `movement_type` enum('OPENING','RECEIPT','PRODUCTION_IN','PRODUCTION_OUT','SALE_OUT','RETURN_IN','ADJUSTMENT_IN','ADJUSTMENT_OUT','TRANSFER_IN','TRANSFER_OUT','COUNT_IN','COUNT_OUT') NOT NULL,
  `quantity` decimal(16,3) NOT NULL COMMENT 'Signed, in base units: positive = in, negative = out',
  `unit_cost` decimal(16,6) NOT NULL DEFAULT '0.000000',
  `total_cost` decimal(16,2) NOT NULL DEFAULT '0.00' COMMENT 'Signed value of the movement',
  `warehouse_qty_after` decimal(16,3) NOT NULL COMMENT 'Product on-hand in this warehouse after the movement',
  `avg_cost_after` decimal(16,6) NOT NULL,
  `entered_uom` varchar(10) DEFAULT NULL,
  `entered_qty` decimal(16,3) DEFAULT NULL,
  `reference_type` varchar(30) NOT NULL,
  `reference_id` int unsigned DEFAULT NULL,
  `reference_no` varchar(40) DEFAULT NULL,
  `reason` varchar(255) DEFAULT NULL,
  `created_by` int unsigned DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `ix_inventory_movements_product` (`product_id`,`created_at`),
  KEY `ix_inventory_movements_wh` (`warehouse_id`,`created_at`),
  KEY `ix_inventory_movements_batch` (`batch_id`),
  KEY `ix_inventory_movements_ref` (`reference_type`,`reference_id`),
  KEY `ix_inventory_movements_type` (`movement_type`,`created_at`),
  KEY `fk_inventory_movements_user` (`created_by`),
  CONSTRAINT `fk_inventory_movements_batch` FOREIGN KEY (`batch_id`) REFERENCES `inventory_batches` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_inventory_movements_product` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_inventory_movements_user` FOREIGN KEY (`created_by`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_inventory_movements_wh` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `chk_inventory_movements_nonzero` CHECK ((`quantity` <> 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `invoice_items`
--

DROP TABLE IF EXISTS `invoice_items`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `invoice_items` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `invoice_id` int unsigned NOT NULL,
  `sales_order_item_id` int unsigned NOT NULL,
  `product_id` int unsigned NOT NULL,
  `description` varchar(200) NOT NULL,
  `uom_code` varchar(10) NOT NULL,
  `quantity` decimal(16,3) NOT NULL,
  `unit_price` decimal(14,4) NOT NULL,
  `discount_amount` decimal(16,2) NOT NULL DEFAULT '0.00',
  `line_total` decimal(16,2) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `ix_invoice_items_invoice` (`invoice_id`),
  KEY `fk_invoice_items_soi` (`sales_order_item_id`),
  KEY `fk_invoice_items_product` (`product_id`),
  CONSTRAINT `fk_invoice_items_invoice` FOREIGN KEY (`invoice_id`) REFERENCES `invoices` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_invoice_items_product` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_invoice_items_soi` FOREIGN KEY (`sales_order_item_id`) REFERENCES `sales_order_items` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `invoices`
--

DROP TABLE IF EXISTS `invoices`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `invoices` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `invoice_no` varchar(30) NOT NULL,
  `sales_order_id` int unsigned NOT NULL,
  `customer_id` int unsigned NOT NULL,
  `invoice_date` date NOT NULL,
  `due_date` date NOT NULL,
  `official_receipt_no` varchar(40) DEFAULT NULL COMMENT 'BIR official receipt / sales invoice reference issued outside the system',
  `subtotal` decimal(16,2) NOT NULL,
  `discount_total` decimal(16,2) NOT NULL DEFAULT '0.00',
  `delivery_charge` decimal(16,2) NOT NULL DEFAULT '0.00',
  `tax_amount` decimal(16,2) NOT NULL DEFAULT '0.00',
  `total_amount` decimal(16,2) NOT NULL,
  `amount_paid` decimal(16,2) NOT NULL DEFAULT '0.00',
  `amount_credited` decimal(16,2) NOT NULL DEFAULT '0.00',
  `status` enum('OPEN','PARTIALLY_PAID','PAID','VOID') NOT NULL DEFAULT 'OPEN',
  `void_reason` varchar(255) DEFAULT NULL,
  `created_by` int unsigned NOT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_invoices_no` (`invoice_no`),
  UNIQUE KEY `uq_invoices_so` (`sales_order_id`),
  KEY `ix_invoices_customer` (`customer_id`,`status`),
  KEY `ix_invoices_due` (`due_date`,`status`),
  KEY `ix_invoices_date` (`invoice_date`),
  KEY `fk_invoices_created` (`created_by`),
  CONSTRAINT `fk_invoices_created` FOREIGN KEY (`created_by`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_invoices_customer` FOREIGN KEY (`customer_id`) REFERENCES `customers` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_invoices_so` FOREIGN KEY (`sales_order_id`) REFERENCES `sales_orders` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `chk_invoices` CHECK (((`total_amount` >= 0) and (`amount_paid` >= 0) and (`amount_credited` >= 0) and ((`amount_paid` + `amount_credited`) <= `total_amount`)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `job_runs`
--

DROP TABLE IF EXISTS `job_runs`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `job_runs` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `job_name` varchar(60) NOT NULL,
  `status` enum('RUNNING','SUCCEEDED','FAILED') NOT NULL,
  `started_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `finished_at` datetime DEFAULT NULL,
  `error_message` varchar(500) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `ix_job_runs` (`job_name`,`started_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `login_attempts`
--

DROP TABLE IF EXISTS `login_attempts`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `login_attempts` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `username_attempted` varchar(100) NOT NULL,
  `user_id` int unsigned DEFAULT NULL,
  `ip_address` varchar(45) DEFAULT NULL,
  `user_agent` varchar(255) DEFAULT NULL,
  `success` tinyint(1) NOT NULL,
  `failure_reason` varchar(40) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `ix_login_attempts_user` (`user_id`,`created_at`),
  KEY `ix_login_attempts_ip` (`ip_address`,`created_at`),
  KEY `ix_login_attempts_created` (`created_at`),
  CONSTRAINT `fk_login_attempts_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `notification_reads`
--

DROP TABLE IF EXISTS `notification_reads`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `notification_reads` (
  `notification_id` int unsigned NOT NULL,
  `user_id` int unsigned NOT NULL,
  `read_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`notification_id`,`user_id`),
  KEY `fk_notification_reads_u` (`user_id`),
  CONSTRAINT `fk_notification_reads_n` FOREIGN KEY (`notification_id`) REFERENCES `notifications` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_notification_reads_u` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `notifications`
--

DROP TABLE IF EXISTS `notifications`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `notifications` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `type` varchar(40) NOT NULL,
  `severity` enum('INFO','WARNING','CRITICAL') NOT NULL DEFAULT 'INFO',
  `title` varchar(150) NOT NULL,
  `message` varchar(500) NOT NULL,
  `link` varchar(255) DEFAULT NULL,
  `permission_code` varchar(60) DEFAULT NULL COMMENT 'Only users holding this permission see the notification',
  `dedupe_key` varchar(150) DEFAULT NULL,
  `resolved_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `active_dedupe_key` varchar(150) GENERATED ALWAYS AS (if((`resolved_at` is null),`dedupe_key`,NULL)) STORED,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_notifications_active` (`active_dedupe_key`),
  KEY `ix_notifications_created` (`created_at`),
  KEY `ix_notifications_type` (`type`,`resolved_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `password_reset_tokens`
--

DROP TABLE IF EXISTS `password_reset_tokens`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `password_reset_tokens` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `user_id` int unsigned NOT NULL,
  `token_hash` char(64) NOT NULL,
  `expires_at` datetime NOT NULL,
  `used_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_password_reset_token` (`token_hash`),
  KEY `ix_password_reset_user` (`user_id`),
  CONSTRAINT `fk_password_reset_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `payment_allocations`
--

DROP TABLE IF EXISTS `payment_allocations`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `payment_allocations` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `payment_id` int unsigned NOT NULL,
  `invoice_id` int unsigned DEFAULT NULL,
  `supplier_bill_id` int unsigned DEFAULT NULL,
  `amount` decimal(16,2) NOT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `ix_pa_payment` (`payment_id`),
  KEY `ix_pa_invoice` (`invoice_id`),
  KEY `ix_pa_bill` (`supplier_bill_id`),
  CONSTRAINT `fk_pa_bill` FOREIGN KEY (`supplier_bill_id`) REFERENCES `supplier_bills` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_pa_invoice` FOREIGN KEY (`invoice_id`) REFERENCES `invoices` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_pa_payment` FOREIGN KEY (`payment_id`) REFERENCES `payments` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `chk_pa` CHECK (((`amount` > 0) and ((`invoice_id` is null) <> (`supplier_bill_id` is null))))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `payments`
--

DROP TABLE IF EXISTS `payments`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `payments` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `payment_no` varchar(30) NOT NULL,
  `direction` enum('IN','OUT') NOT NULL,
  `payment_type` enum('CUSTOMER_RECEIPT','SUPPLIER_PAYMENT','CUSTOMER_REFUND','EXPENSE') NOT NULL,
  `customer_id` int unsigned DEFAULT NULL,
  `supplier_id` int unsigned DEFAULT NULL,
  `expense_id` int unsigned DEFAULT NULL,
  `payment_date` date NOT NULL,
  `method` enum('CASH','BANK_TRANSFER','CHECK','GCASH','MAYA','CUSTOMER_CREDIT','OTHER') NOT NULL,
  `reference_no` varchar(60) DEFAULT NULL COMMENT 'External reference (check no., bank/e-wallet transaction id). Never card or bank credentials.',
  `amount` decimal(16,2) NOT NULL,
  `allocated_amount` decimal(16,2) NOT NULL DEFAULT '0.00',
  `status` enum('POSTED','VOIDED') NOT NULL DEFAULT 'POSTED',
  `idempotency_key` varchar(64) DEFAULT NULL,
  `notes` varchar(255) DEFAULT NULL,
  `voided_by` int unsigned DEFAULT NULL,
  `voided_at` datetime DEFAULT NULL,
  `void_reason` varchar(255) DEFAULT NULL,
  `created_by` int unsigned NOT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `active_reference` varchar(80) GENERATED ALWAYS AS (if(((`status` = _utf8mb4'POSTED') and (`reference_no` is not null)),concat(`direction`,_utf8mb4':',`method`,_utf8mb4':',`reference_no`),NULL)) STORED,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_payments_no` (`payment_no`),
  UNIQUE KEY `uq_payments_idempotency` (`idempotency_key`),
  UNIQUE KEY `uq_payments_active_reference` (`active_reference`),
  KEY `ix_payments_customer` (`customer_id`,`payment_date`),
  KEY `ix_payments_supplier` (`supplier_id`,`payment_date`),
  KEY `ix_payments_date` (`payment_date`,`direction`),
  KEY `fk_payments_expense` (`expense_id`),
  KEY `fk_payments_created` (`created_by`),
  KEY `fk_payments_voided` (`voided_by`),
  CONSTRAINT `fk_payments_created` FOREIGN KEY (`created_by`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_payments_customer` FOREIGN KEY (`customer_id`) REFERENCES `customers` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_payments_expense` FOREIGN KEY (`expense_id`) REFERENCES `expenses` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_payments_supplier` FOREIGN KEY (`supplier_id`) REFERENCES `suppliers` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_payments_voided` FOREIGN KEY (`voided_by`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `chk_payments` CHECK (((`amount` > 0) and (`allocated_amount` >= 0) and (`allocated_amount` <= `amount`)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `permissions`
--

DROP TABLE IF EXISTS `permissions`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `permissions` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `code` varchar(60) NOT NULL,
  `module` varchar(40) NOT NULL,
  `description` varchar(255) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_permissions_code` (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `product_categories`
--

DROP TABLE IF EXISTS `product_categories`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `product_categories` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `code` varchar(30) NOT NULL,
  `name` varchar(80) NOT NULL,
  `category_class` enum('RAW_MATERIAL','FINISHED_GOOD','BY_PRODUCT','SUPPLY') NOT NULL,
  `description` varchar(255) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_product_categories_code` (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `product_uom_conversions`
--

DROP TABLE IF EXISTS `product_uom_conversions`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `product_uom_conversions` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `product_id` int unsigned NOT NULL,
  `uom_id` int unsigned NOT NULL,
  `factor_to_base` decimal(16,6) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_product_uom` (`product_id`,`uom_id`),
  KEY `fk_product_uom_uom` (`uom_id`),
  CONSTRAINT `fk_product_uom_product` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_product_uom_uom` FOREIGN KEY (`uom_id`) REFERENCES `units_of_measure` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `chk_product_uom_factor` CHECK ((`factor_to_base` > 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `production_batches`
--

DROP TABLE IF EXISTS `production_batches`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `production_batches` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `batch_no` varchar(30) NOT NULL,
  `production_date` date NOT NULL,
  `shift` enum('MORNING','AFTERNOON','NIGHT') NOT NULL DEFAULT 'MORNING',
  `production_line_id` int unsigned DEFAULT NULL,
  `operator_id` int unsigned DEFAULT NULL,
  `variety_id` int unsigned DEFAULT NULL,
  `input_warehouse_id` int unsigned NOT NULL,
  `output_warehouse_id` int unsigned NOT NULL,
  `status` enum('SCHEDULED','IN_PROGRESS','QUALITY_INSPECTION','COMPLETED','CLOSED','CANCELLED') NOT NULL DEFAULT 'SCHEDULED',
  `input_moisture_pct` decimal(6,3) DEFAULT NULL,
  `output_moisture_pct` decimal(6,3) DEFAULT NULL,
  `total_input_kg` decimal(16,3) NOT NULL DEFAULT '0.000',
  `total_main_output_kg` decimal(16,3) NOT NULL DEFAULT '0.000',
  `total_byproduct_kg` decimal(16,3) NOT NULL DEFAULT '0.000',
  `total_waste_kg` decimal(16,3) NOT NULL DEFAULT '0.000',
  `moisture_loss_kg` decimal(16,3) NOT NULL DEFAULT '0.000',
  `unexplained_loss_kg` decimal(16,3) NOT NULL DEFAULT '0.000',
  `unexplained_loss_pct` decimal(8,3) NOT NULL DEFAULT '0.000',
  `yield_pct` decimal(8,3) DEFAULT NULL COMMENT 'Main (whole/head) rice output / palay input x 100',
  `milled_recovery_pct` decimal(8,3) DEFAULT NULL COMMENT 'All rice incl. broken / palay input x 100',
  `input_cost` decimal(16,2) NOT NULL DEFAULT '0.00',
  `conversion_cost` decimal(16,2) NOT NULL DEFAULT '0.00',
  `byproduct_credit` decimal(16,2) NOT NULL DEFAULT '0.00',
  `total_cost` decimal(16,2) NOT NULL DEFAULT '0.00',
  `review_required` tinyint(1) NOT NULL DEFAULT '0',
  `reviewed_by` int unsigned DEFAULT NULL,
  `reviewed_at` datetime DEFAULT NULL,
  `review_notes` varchar(500) DEFAULT NULL,
  `started_at` datetime DEFAULT NULL,
  `inspection_at` datetime DEFAULT NULL,
  `completed_at` datetime DEFAULT NULL,
  `completed_by` int unsigned DEFAULT NULL,
  `closed_at` datetime DEFAULT NULL,
  `cancel_reason` varchar(255) DEFAULT NULL,
  `notes` varchar(500) DEFAULT NULL,
  `created_by` int unsigned NOT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_production_batches_no` (`batch_no`),
  KEY `ix_production_batches_date` (`production_date`),
  KEY `ix_production_batches_status` (`status`),
  KEY `ix_production_batches_operator` (`operator_id`),
  KEY `fk_pb_line` (`production_line_id`),
  KEY `fk_pb_variety` (`variety_id`),
  KEY `fk_pb_in_wh` (`input_warehouse_id`),
  KEY `fk_pb_out_wh` (`output_warehouse_id`),
  KEY `fk_pb_reviewed` (`reviewed_by`),
  KEY `fk_pb_completed` (`completed_by`),
  KEY `fk_pb_created` (`created_by`),
  CONSTRAINT `fk_pb_completed` FOREIGN KEY (`completed_by`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_pb_created` FOREIGN KEY (`created_by`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_pb_in_wh` FOREIGN KEY (`input_warehouse_id`) REFERENCES `warehouses` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_pb_line` FOREIGN KEY (`production_line_id`) REFERENCES `production_lines` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_pb_operator` FOREIGN KEY (`operator_id`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_pb_out_wh` FOREIGN KEY (`output_warehouse_id`) REFERENCES `warehouses` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_pb_reviewed` FOREIGN KEY (`reviewed_by`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_pb_variety` FOREIGN KEY (`variety_id`) REFERENCES `rice_varieties` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `production_inputs`
--

DROP TABLE IF EXISTS `production_inputs`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `production_inputs` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `production_batch_id` int unsigned NOT NULL,
  `product_id` int unsigned NOT NULL,
  `inventory_batch_id` int unsigned NOT NULL,
  `quantity_kg` decimal(16,3) NOT NULL,
  `unit_cost` decimal(16,6) DEFAULT NULL,
  `total_cost` decimal(16,2) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_production_inputs` (`production_batch_id`,`inventory_batch_id`),
  KEY `fk_pi_product` (`product_id`),
  KEY `fk_pi_inv_batch` (`inventory_batch_id`),
  CONSTRAINT `fk_pi_batch` FOREIGN KEY (`production_batch_id`) REFERENCES `production_batches` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_pi_inv_batch` FOREIGN KEY (`inventory_batch_id`) REFERENCES `inventory_batches` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_pi_product` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `chk_production_inputs` CHECK ((`quantity_kg` > 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `production_lines`
--

DROP TABLE IF EXISTS `production_lines`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `production_lines` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `code` varchar(20) NOT NULL,
  `name` varchar(100) NOT NULL,
  `capacity_kg_per_hour` decimal(12,2) DEFAULT NULL,
  `is_active` tinyint(1) NOT NULL DEFAULT '1',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_production_lines_code` (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `production_outputs`
--

DROP TABLE IF EXISTS `production_outputs`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `production_outputs` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `production_batch_id` int unsigned NOT NULL,
  `product_id` int unsigned DEFAULT NULL,
  `output_type` enum('MAIN','BROKEN','BY_PRODUCT','WASTE') NOT NULL,
  `description` varchar(100) DEFAULT NULL,
  `quantity_kg` decimal(16,3) NOT NULL,
  `sacks` int unsigned DEFAULT NULL,
  `unit_cost` decimal(16,6) DEFAULT NULL,
  `total_cost` decimal(16,2) DEFAULT NULL,
  `inventory_batch_id` int unsigned DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `ix_po_batch` (`production_batch_id`),
  KEY `fk_pout_product` (`product_id`),
  KEY `fk_pout_inv_batch` (`inventory_batch_id`),
  CONSTRAINT `fk_pout_batch` FOREIGN KEY (`production_batch_id`) REFERENCES `production_batches` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_pout_inv_batch` FOREIGN KEY (`inventory_batch_id`) REFERENCES `inventory_batches` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_pout_product` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `chk_production_outputs` CHECK ((`quantity_kg` > 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `production_quality_checks`
--

DROP TABLE IF EXISTS `production_quality_checks`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `production_quality_checks` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `production_batch_id` int unsigned NOT NULL,
  `checked_by` int unsigned NOT NULL,
  `checked_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `moisture_pct` decimal(6,3) DEFAULT NULL,
  `broken_pct` decimal(6,3) DEFAULT NULL,
  `whiteness` decimal(6,2) DEFAULT NULL,
  `foreign_matter_pct` decimal(6,3) DEFAULT NULL,
  `result` enum('PASSED','CONDITIONAL','FAILED') NOT NULL,
  `remarks` varchar(255) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `ix_pqc_batch` (`production_batch_id`),
  KEY `fk_pqc_user` (`checked_by`),
  CONSTRAINT `fk_pqc_batch` FOREIGN KEY (`production_batch_id`) REFERENCES `production_batches` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_pqc_user` FOREIGN KEY (`checked_by`) REFERENCES `users` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `products`
--

DROP TABLE IF EXISTS `products`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `products` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `sku` varchar(40) NOT NULL,
  `barcode` varchar(64) DEFAULT NULL,
  `name` varchar(150) NOT NULL,
  `description` varchar(500) DEFAULT NULL,
  `category_id` int unsigned NOT NULL,
  `variety_id` int unsigned DEFAULT NULL,
  `grade` varchar(40) DEFAULT NULL,
  `base_uom_id` int unsigned NOT NULL,
  `sack_weight_kg` decimal(10,3) DEFAULT NULL COMMENT 'Weight of one sack/pack for this product; required to sell or receive in sacks',
  `purchase_cost` decimal(14,4) NOT NULL DEFAULT '0.0000' COMMENT 'Reference cost per base unit (last purchase or standard)',
  `selling_price` decimal(14,4) NOT NULL DEFAULT '0.0000' COMMENT 'Default selling price per base unit',
  `avg_cost` decimal(16,6) NOT NULL DEFAULT '0.000000' COMMENT 'Moving weighted-average cost per base unit (system maintained)',
  `reorder_level` decimal(16,3) NOT NULL DEFAULT '0.000',
  `is_sellable` tinyint(1) NOT NULL DEFAULT '1',
  `is_purchasable` tinyint(1) NOT NULL DEFAULT '0',
  `requires_inspection` tinyint(1) NOT NULL DEFAULT '0',
  `shelf_life_days` smallint unsigned DEFAULT NULL,
  `archived_at` datetime DEFAULT NULL,
  `created_by` int unsigned DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_products_sku` (`sku`),
  UNIQUE KEY `uq_products_barcode` (`barcode`),
  KEY `ix_products_name` (`name`),
  KEY `ix_products_category` (`category_id`),
  KEY `ix_products_variety` (`variety_id`),
  KEY `fk_products_uom` (`base_uom_id`),
  KEY `fk_products_created_by` (`created_by`),
  CONSTRAINT `fk_products_category` FOREIGN KEY (`category_id`) REFERENCES `product_categories` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_products_created_by` FOREIGN KEY (`created_by`) REFERENCES `users` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_products_uom` FOREIGN KEY (`base_uom_id`) REFERENCES `units_of_measure` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_products_variety` FOREIGN KEY (`variety_id`) REFERENCES `rice_varieties` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `chk_products_money` CHECK (((`purchase_cost` >= 0) and (`selling_price` >= 0) and (`avg_cost` >= 0) and (`reorder_level` >= 0))),
  CONSTRAINT `chk_products_sack` CHECK (((`sack_weight_kg` is null) or (`sack_weight_kg` > 0)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `purchase_order_items`
--

DROP TABLE IF EXISTS `purchase_order_items`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `purchase_order_items` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `purchase_order_id` int unsigned NOT NULL,
  `product_id` int unsigned NOT NULL,
  `quantity_kg` decimal(16,3) NOT NULL,
  `price_per_kg` decimal(14,4) NOT NULL,
  `line_total` decimal(16,2) NOT NULL,
  `received_kg` decimal(16,3) NOT NULL DEFAULT '0.000',
  `notes` varchar(255) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `ix_po_items_po` (`purchase_order_id`),
  KEY `fk_po_items_product` (`product_id`),
  CONSTRAINT `fk_po_items_po` FOREIGN KEY (`purchase_order_id`) REFERENCES `purchase_orders` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_po_items_product` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `chk_po_items` CHECK (((`quantity_kg` > 0) and (`price_per_kg` >= 0) and (`received_kg` >= 0)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `purchase_orders`
--

DROP TABLE IF EXISTS `purchase_orders`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `purchase_orders` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `po_no` varchar(30) NOT NULL,
  `supplier_id` int unsigned NOT NULL,
  `warehouse_id` int unsigned NOT NULL,
  `order_date` date NOT NULL,
  `expected_date` date DEFAULT NULL,
  `status` enum('DRAFT','PENDING_APPROVAL','APPROVED','PARTIALLY_RECEIVED','RECEIVED','CLOSED','REJECTED','CANCELLED') NOT NULL DEFAULT 'DRAFT',
  `estimated_total` decimal(16,2) NOT NULL DEFAULT '0.00',
  `notes` varchar(500) DEFAULT NULL,
  `submitted_at` datetime DEFAULT NULL,
  `approved_by` int unsigned DEFAULT NULL,
  `approved_at` datetime DEFAULT NULL,
  `approval_notes` varchar(255) DEFAULT NULL,
  `closed_by` int unsigned DEFAULT NULL,
  `closed_at` datetime DEFAULT NULL,
  `created_by` int unsigned NOT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_purchase_orders_no` (`po_no`),
  KEY `ix_purchase_orders_supplier` (`supplier_id`,`order_date`),
  KEY `ix_purchase_orders_status` (`status`),
  KEY `ix_purchase_orders_date` (`order_date`),
  KEY `fk_purchase_orders_wh` (`warehouse_id`),
  KEY `fk_purchase_orders_created` (`created_by`),
  KEY `fk_purchase_orders_approved` (`approved_by`),
  CONSTRAINT `fk_purchase_orders_approved` FOREIGN KEY (`approved_by`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_purchase_orders_created` FOREIGN KEY (`created_by`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_purchase_orders_supplier` FOREIGN KEY (`supplier_id`) REFERENCES `suppliers` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_purchase_orders_wh` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `quality_inspections`
--

DROP TABLE IF EXISTS `quality_inspections`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `quality_inspections` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `goods_receipt_item_id` int unsigned NOT NULL,
  `inspected_by` int unsigned NOT NULL,
  `inspected_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `moisture_pct` decimal(6,3) DEFAULT NULL,
  `impurity_pct` decimal(6,3) DEFAULT NULL,
  `damaged_pct` decimal(6,3) DEFAULT NULL,
  `discolored_pct` decimal(6,3) DEFAULT NULL,
  `immature_pct` decimal(6,3) DEFAULT NULL,
  `grain_quality` varchar(40) DEFAULT NULL,
  `result` enum('PASSED','CONDITIONAL','FAILED') NOT NULL,
  `remarks` varchar(255) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_quality_inspections_item` (`goods_receipt_item_id`),
  KEY `fk_quality_inspections_user` (`inspected_by`),
  CONSTRAINT `fk_quality_inspections_item` FOREIGN KEY (`goods_receipt_item_id`) REFERENCES `goods_receipt_items` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_quality_inspections_user` FOREIGN KEY (`inspected_by`) REFERENCES `users` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `rice_varieties`
--

DROP TABLE IF EXISTS `rice_varieties`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `rice_varieties` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `code` varchar(30) NOT NULL,
  `name` varchar(80) NOT NULL,
  `description` varchar(255) DEFAULT NULL,
  `is_active` tinyint(1) NOT NULL DEFAULT '1',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_rice_varieties_code` (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `role_permissions`
--

DROP TABLE IF EXISTS `role_permissions`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `role_permissions` (
  `role_id` int unsigned NOT NULL,
  `permission_id` int unsigned NOT NULL,
  PRIMARY KEY (`role_id`,`permission_id`),
  KEY `ix_role_permissions_perm` (`permission_id`),
  CONSTRAINT `fk_role_permissions_perm` FOREIGN KEY (`permission_id`) REFERENCES `permissions` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_role_permissions_role` FOREIGN KEY (`role_id`) REFERENCES `roles` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `roles`
--

DROP TABLE IF EXISTS `roles`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `roles` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `code` varchar(40) NOT NULL,
  `name` varchar(80) NOT NULL,
  `description` varchar(255) DEFAULT NULL,
  `is_system` tinyint(1) NOT NULL DEFAULT '0',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_roles_code` (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `sales_order_items`
--

DROP TABLE IF EXISTS `sales_order_items`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `sales_order_items` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `sales_order_id` int unsigned NOT NULL,
  `product_id` int unsigned NOT NULL,
  `uom_code` varchar(10) NOT NULL COMMENT 'Unit entered on the document',
  `quantity` decimal(16,3) NOT NULL COMMENT 'Quantity in the entered unit',
  `quantity_base` decimal(16,3) NOT NULL COMMENT 'Quantity in product base unit (kg/pcs)',
  `unit_price` decimal(14,4) NOT NULL COMMENT 'Price per entered unit',
  `discount_pct` decimal(6,3) NOT NULL DEFAULT '0.000',
  `discount_amount` decimal(16,2) NOT NULL DEFAULT '0.00',
  `line_total` decimal(16,2) NOT NULL,
  `qty_delivered_base` decimal(16,3) NOT NULL DEFAULT '0.000',
  `qty_returned_base` decimal(16,3) NOT NULL DEFAULT '0.000',
  `preferred_batch_id` int unsigned DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `ix_so_items_so` (`sales_order_id`),
  KEY `ix_so_items_product` (`product_id`),
  KEY `fk_so_items_batch` (`preferred_batch_id`),
  CONSTRAINT `fk_so_items_batch` FOREIGN KEY (`preferred_batch_id`) REFERENCES `inventory_batches` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_so_items_product` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_so_items_so` FOREIGN KEY (`sales_order_id`) REFERENCES `sales_orders` (`id`) ON DELETE CASCADE,
  CONSTRAINT `chk_so_items` CHECK (((`quantity` > 0) and (`quantity_base` > 0) and (`unit_price` >= 0) and (`discount_pct` >= 0) and (`discount_pct` <= 100) and (`qty_delivered_base` >= 0) and (`qty_delivered_base` <= `quantity_base`) and (`qty_returned_base` >= 0) and (`qty_returned_base` <= `qty_delivered_base`)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `sales_orders`
--

DROP TABLE IF EXISTS `sales_orders`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `sales_orders` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `so_no` varchar(30) NOT NULL,
  `customer_id` int unsigned NOT NULL,
  `warehouse_id` int unsigned NOT NULL,
  `order_date` date NOT NULL,
  `required_date` date DEFAULT NULL,
  `sale_type` enum('CASH','CREDIT') NOT NULL DEFAULT 'CASH',
  `status` enum('QUOTATION','DRAFT','CONFIRMED','PACKED','PARTIALLY_DELIVERED','DELIVERED','COMPLETED','CANCELLED') NOT NULL DEFAULT 'DRAFT',
  `subtotal` decimal(16,2) NOT NULL DEFAULT '0.00',
  `discount_total` decimal(16,2) NOT NULL DEFAULT '0.00',
  `delivery_charge` decimal(16,2) NOT NULL DEFAULT '0.00',
  `tax_rate` decimal(6,3) NOT NULL DEFAULT '0.000',
  `tax_amount` decimal(16,2) NOT NULL DEFAULT '0.00',
  `grand_total` decimal(16,2) NOT NULL DEFAULT '0.00',
  `discount_approved_by` int unsigned DEFAULT NULL,
  `delivery_address` varchar(255) DEFAULT NULL,
  `notes` varchar(500) DEFAULT NULL,
  `confirmed_by` int unsigned DEFAULT NULL,
  `confirmed_at` datetime DEFAULT NULL,
  `packed_at` datetime DEFAULT NULL,
  `completed_at` datetime DEFAULT NULL,
  `cancelled_at` datetime DEFAULT NULL,
  `cancel_reason` varchar(255) DEFAULT NULL,
  `created_by` int unsigned NOT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_sales_orders_no` (`so_no`),
  KEY `ix_sales_orders_customer` (`customer_id`,`order_date`),
  KEY `ix_sales_orders_status` (`status`),
  KEY `ix_sales_orders_date` (`order_date`),
  KEY `ix_sales_orders_wh_status` (`warehouse_id`,`status`),
  KEY `fk_so_disc` (`discount_approved_by`),
  KEY `fk_so_confirmed` (`confirmed_by`),
  KEY `fk_so_created` (`created_by`),
  CONSTRAINT `fk_so_confirmed` FOREIGN KEY (`confirmed_by`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_so_created` FOREIGN KEY (`created_by`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_so_customer` FOREIGN KEY (`customer_id`) REFERENCES `customers` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_so_disc` FOREIGN KEY (`discount_approved_by`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_so_wh` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `chk_sales_orders` CHECK (((`subtotal` >= 0) and (`discount_total` >= 0) and (`delivery_charge` >= 0) and (`tax_amount` >= 0) and (`grand_total` >= 0)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `sales_return_items`
--

DROP TABLE IF EXISTS `sales_return_items`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `sales_return_items` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `sales_return_id` int unsigned NOT NULL,
  `sales_order_item_id` int unsigned NOT NULL,
  `product_id` int unsigned NOT NULL,
  `batch_id` int unsigned NOT NULL,
  `quantity_base` decimal(16,3) NOT NULL,
  `item_condition` enum('RESALABLE','DAMAGED') NOT NULL DEFAULT 'RESALABLE',
  `credit_amount` decimal(16,2) NOT NULL,
  `unit_cost` decimal(16,6) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `fk_sri_return` (`sales_return_id`),
  KEY `fk_sri_soi` (`sales_order_item_id`),
  KEY `fk_sri_product` (`product_id`),
  KEY `fk_sri_batch` (`batch_id`),
  CONSTRAINT `fk_sri_batch` FOREIGN KEY (`batch_id`) REFERENCES `inventory_batches` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_sri_product` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_sri_return` FOREIGN KEY (`sales_return_id`) REFERENCES `sales_returns` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_sri_soi` FOREIGN KEY (`sales_order_item_id`) REFERENCES `sales_order_items` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `chk_sales_return_items` CHECK (((`quantity_base` > 0) and (`credit_amount` >= 0)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `sales_returns`
--

DROP TABLE IF EXISTS `sales_returns`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `sales_returns` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `return_no` varchar(30) NOT NULL COMMENT 'Also serves as the credit memo number',
  `sales_order_id` int unsigned NOT NULL,
  `invoice_id` int unsigned NOT NULL,
  `customer_id` int unsigned NOT NULL,
  `warehouse_id` int unsigned NOT NULL,
  `return_date` date NOT NULL,
  `reason` varchar(255) NOT NULL,
  `credit_amount` decimal(16,2) NOT NULL,
  `applied_to_invoice` decimal(16,2) NOT NULL DEFAULT '0.00',
  `credited_to_customer` decimal(16,2) NOT NULL DEFAULT '0.00',
  `cost_total` decimal(16,2) NOT NULL DEFAULT '0.00',
  `created_by` int unsigned NOT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_sales_returns_no` (`return_no`),
  KEY `ix_sales_returns_so` (`sales_order_id`),
  KEY `ix_sales_returns_date` (`return_date`),
  KEY `fk_sr_invoice` (`invoice_id`),
  KEY `fk_sr_customer` (`customer_id`),
  KEY `fk_sr_wh` (`warehouse_id`),
  KEY `fk_sr_user` (`created_by`),
  CONSTRAINT `fk_sr_customer` FOREIGN KEY (`customer_id`) REFERENCES `customers` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_sr_invoice` FOREIGN KEY (`invoice_id`) REFERENCES `invoices` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_sr_so` FOREIGN KEY (`sales_order_id`) REFERENCES `sales_orders` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_sr_user` FOREIGN KEY (`created_by`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_sr_wh` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `chk_sales_returns` CHECK (((`credit_amount` >= 0) and ((`applied_to_invoice` + `credited_to_customer`) = `credit_amount`)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `schema_migrations`
--

DROP TABLE IF EXISTS `schema_migrations`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `schema_migrations` (
  `name` varchar(120) NOT NULL,
  `applied_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `sessions`
--

DROP TABLE IF EXISTS `sessions`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `sessions` (
  `session_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  `expires` int unsigned NOT NULL,
  `data` mediumtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin,
  PRIMARY KEY (`session_id`),
  KEY `ix_sessions_expires` (`expires`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `stock_adjustments`
--

DROP TABLE IF EXISTS `stock_adjustments`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `stock_adjustments` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `adjustment_no` varchar(30) NOT NULL,
  `adjustment_date` date NOT NULL,
  `warehouse_id` int unsigned NOT NULL,
  `product_id` int unsigned NOT NULL,
  `batch_id` int unsigned NOT NULL,
  `direction` enum('IN','OUT') NOT NULL,
  `quantity` decimal(16,3) NOT NULL,
  `unit_cost` decimal(16,6) NOT NULL DEFAULT '0.000000',
  `reason_code` enum('DAMAGE','SPOILAGE','SPILLAGE','PEST','FOUND','CORRECTION','SAMPLE','OPENING_BALANCE','OTHER') NOT NULL,
  `reason` varchar(255) NOT NULL,
  `created_by` int unsigned NOT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_stock_adjustments_no` (`adjustment_no`),
  KEY `ix_stock_adjustments_date` (`adjustment_date`),
  KEY `fk_stock_adjustments_wh` (`warehouse_id`),
  KEY `fk_stock_adjustments_product` (`product_id`),
  KEY `fk_stock_adjustments_batch` (`batch_id`),
  KEY `fk_stock_adjustments_user` (`created_by`),
  CONSTRAINT `fk_stock_adjustments_batch` FOREIGN KEY (`batch_id`) REFERENCES `inventory_batches` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_stock_adjustments_product` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_stock_adjustments_user` FOREIGN KEY (`created_by`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_stock_adjustments_wh` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `chk_stock_adjustments_qty` CHECK ((`quantity` > 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `stock_count_items`
--

DROP TABLE IF EXISTS `stock_count_items`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `stock_count_items` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `stock_count_id` int unsigned NOT NULL,
  `product_id` int unsigned NOT NULL,
  `batch_id` int unsigned NOT NULL,
  `system_qty` decimal(16,3) NOT NULL COMMENT 'Snapshot when the count sheet was generated',
  `counted_qty` decimal(16,3) DEFAULT NULL,
  `posted_system_qty` decimal(16,3) DEFAULT NULL COMMENT 'Ledger quantity at posting time',
  `variance_qty` decimal(16,3) DEFAULT NULL,
  `unit_cost` decimal(16,6) DEFAULT NULL,
  `notes` varchar(255) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_stock_count_items` (`stock_count_id`,`batch_id`),
  KEY `fk_stock_count_items_product` (`product_id`),
  KEY `fk_stock_count_items_batch` (`batch_id`),
  CONSTRAINT `fk_stock_count_items_batch` FOREIGN KEY (`batch_id`) REFERENCES `inventory_batches` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_stock_count_items_count` FOREIGN KEY (`stock_count_id`) REFERENCES `stock_counts` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_stock_count_items_product` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `chk_stock_count_items_counted` CHECK (((`counted_qty` is null) or (`counted_qty` >= 0)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `stock_counts`
--

DROP TABLE IF EXISTS `stock_counts`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `stock_counts` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `count_no` varchar(30) NOT NULL,
  `count_date` date NOT NULL,
  `warehouse_id` int unsigned NOT NULL,
  `status` enum('COUNTING','POSTED','CANCELLED') NOT NULL DEFAULT 'COUNTING',
  `notes` varchar(255) DEFAULT NULL,
  `created_by` int unsigned NOT NULL,
  `posted_by` int unsigned DEFAULT NULL,
  `posted_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_stock_counts_no` (`count_no`),
  KEY `ix_stock_counts_status` (`status`),
  KEY `fk_stock_counts_wh` (`warehouse_id`),
  KEY `fk_stock_counts_created` (`created_by`),
  KEY `fk_stock_counts_posted` (`posted_by`),
  CONSTRAINT `fk_stock_counts_created` FOREIGN KEY (`created_by`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_stock_counts_posted` FOREIGN KEY (`posted_by`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_stock_counts_wh` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `stock_transfer_items`
--

DROP TABLE IF EXISTS `stock_transfer_items`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `stock_transfer_items` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `transfer_id` int unsigned NOT NULL,
  `product_id` int unsigned NOT NULL,
  `batch_id` int unsigned NOT NULL,
  `quantity` decimal(16,3) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `fk_stock_transfer_items_transfer` (`transfer_id`),
  KEY `fk_stock_transfer_items_product` (`product_id`),
  KEY `fk_stock_transfer_items_batch` (`batch_id`),
  CONSTRAINT `fk_stock_transfer_items_batch` FOREIGN KEY (`batch_id`) REFERENCES `inventory_batches` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_stock_transfer_items_product` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_stock_transfer_items_transfer` FOREIGN KEY (`transfer_id`) REFERENCES `stock_transfers` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `chk_stock_transfer_items_qty` CHECK ((`quantity` > 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `stock_transfers`
--

DROP TABLE IF EXISTS `stock_transfers`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `stock_transfers` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `transfer_no` varchar(30) NOT NULL,
  `transfer_date` date NOT NULL,
  `from_warehouse_id` int unsigned NOT NULL,
  `to_warehouse_id` int unsigned NOT NULL,
  `notes` varchar(255) DEFAULT NULL,
  `created_by` int unsigned NOT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_stock_transfers_no` (`transfer_no`),
  KEY `ix_stock_transfers_date` (`transfer_date`),
  KEY `fk_stock_transfers_from` (`from_warehouse_id`),
  KEY `fk_stock_transfers_to` (`to_warehouse_id`),
  KEY `fk_stock_transfers_user` (`created_by`),
  CONSTRAINT `fk_stock_transfers_from` FOREIGN KEY (`from_warehouse_id`) REFERENCES `warehouses` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_stock_transfers_to` FOREIGN KEY (`to_warehouse_id`) REFERENCES `warehouses` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_stock_transfers_user` FOREIGN KEY (`created_by`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `chk_stock_transfers_wh` CHECK ((`from_warehouse_id` <> `to_warehouse_id`))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `supplier_bills`
--

DROP TABLE IF EXISTS `supplier_bills`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `supplier_bills` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `bill_no` varchar(30) NOT NULL,
  `supplier_id` int unsigned NOT NULL,
  `goods_receipt_id` int unsigned DEFAULT NULL,
  `supplier_invoice_ref` varchar(50) DEFAULT NULL,
  `bill_date` date NOT NULL,
  `due_date` date NOT NULL,
  `amount` decimal(16,2) NOT NULL,
  `amount_paid` decimal(16,2) NOT NULL DEFAULT '0.00',
  `status` enum('OPEN','PARTIALLY_PAID','PAID','VOID') NOT NULL DEFAULT 'OPEN',
  `notes` varchar(255) DEFAULT NULL,
  `created_by` int unsigned NOT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_supplier_bills_no` (`bill_no`),
  UNIQUE KEY `uq_supplier_bills_gr` (`goods_receipt_id`),
  KEY `ix_supplier_bills_supplier` (`supplier_id`,`status`),
  KEY `ix_supplier_bills_due` (`due_date`,`status`),
  KEY `fk_supplier_bills_user` (`created_by`),
  CONSTRAINT `fk_supplier_bills_gr` FOREIGN KEY (`goods_receipt_id`) REFERENCES `goods_receipts` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_supplier_bills_supplier` FOREIGN KEY (`supplier_id`) REFERENCES `suppliers` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_supplier_bills_user` FOREIGN KEY (`created_by`) REFERENCES `users` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `chk_supplier_bills` CHECK (((`amount` >= 0) and (`amount_paid` >= 0) and (`amount_paid` <= `amount`)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `suppliers`
--

DROP TABLE IF EXISTS `suppliers`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `suppliers` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `code` varchar(20) NOT NULL,
  `name` varchar(150) NOT NULL,
  `supplier_type` enum('FARMER','TRADER','COOPERATIVE','SUPPLIES_VENDOR','OTHER') NOT NULL DEFAULT 'FARMER',
  `contact_person` varchar(100) DEFAULT NULL,
  `phone` varchar(30) DEFAULT NULL,
  `email` varchar(150) DEFAULT NULL,
  `address` varchar(255) DEFAULT NULL,
  `tin` varchar(20) DEFAULT NULL,
  `payment_terms_days` smallint unsigned NOT NULL DEFAULT '0',
  `status` enum('ACTIVE','INACTIVE','BLOCKED') NOT NULL DEFAULT 'ACTIVE',
  `notes` varchar(500) DEFAULT NULL,
  `archived_at` datetime DEFAULT NULL,
  `created_by` int unsigned DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_suppliers_code` (`code`),
  KEY `ix_suppliers_name` (`name`),
  KEY `ix_suppliers_status` (`status`),
  KEY `fk_suppliers_created_by` (`created_by`),
  CONSTRAINT `fk_suppliers_created_by` FOREIGN KEY (`created_by`) REFERENCES `users` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `system_settings`
--

DROP TABLE IF EXISTS `system_settings`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `system_settings` (
  `setting_key` varchar(80) NOT NULL,
  `setting_value` text,
  `value_type` enum('string','number','boolean','enum','text') NOT NULL DEFAULT 'string',
  `category` varchar(40) NOT NULL,
  `label` varchar(120) NOT NULL,
  `description` varchar(500) DEFAULT NULL,
  `options` varchar(500) DEFAULT NULL COMMENT 'Comma-separated allowed values for enum settings',
  `min_value` decimal(16,4) DEFAULT NULL,
  `max_value` decimal(16,4) DEFAULT NULL,
  `sort_order` smallint NOT NULL DEFAULT '0',
  `updated_by` int unsigned DEFAULT NULL,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`setting_key`),
  KEY `ix_system_settings_category` (`category`,`sort_order`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `units_of_measure`
--

DROP TABLE IF EXISTS `units_of_measure`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `units_of_measure` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `code` varchar(10) NOT NULL,
  `name` varchar(40) NOT NULL,
  `dimension` enum('WEIGHT','COUNT') NOT NULL,
  `to_base_factor` decimal(16,6) DEFAULT NULL COMMENT 'Fixed factor to kg (WEIGHT) or pcs (COUNT); NULL = product-specific (e.g. sack)',
  `is_active` tinyint(1) NOT NULL DEFAULT '1',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_uom_code` (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `user_permissions`
--

DROP TABLE IF EXISTS `user_permissions`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `user_permissions` (
  `user_id` int unsigned NOT NULL,
  `permission_id` int unsigned NOT NULL,
  `effect` enum('ALLOW','DENY') NOT NULL,
  `granted_by` int unsigned DEFAULT NULL,
  `granted_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`user_id`,`permission_id`),
  KEY `fk_user_permissions_perm` (`permission_id`),
  CONSTRAINT `fk_user_permissions_perm` FOREIGN KEY (`permission_id`) REFERENCES `permissions` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_user_permissions_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `user_roles`
--

DROP TABLE IF EXISTS `user_roles`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `user_roles` (
  `user_id` int unsigned NOT NULL,
  `role_id` int unsigned NOT NULL,
  `assigned_by` int unsigned DEFAULT NULL,
  `assigned_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`user_id`,`role_id`),
  KEY `ix_user_roles_role` (`role_id`),
  CONSTRAINT `fk_user_roles_role` FOREIGN KEY (`role_id`) REFERENCES `roles` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_user_roles_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `users`
--

DROP TABLE IF EXISTS `users`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `users` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `username` varchar(50) NOT NULL,
  `email` varchar(150) DEFAULT NULL,
  `full_name` varchar(120) NOT NULL,
  `password_hash` varchar(100) NOT NULL,
  `is_active` tinyint(1) NOT NULL DEFAULT '1',
  `must_change_password` tinyint(1) NOT NULL DEFAULT '0',
  `session_version` int unsigned NOT NULL DEFAULT '1',
  `failed_login_count` int unsigned NOT NULL DEFAULT '0',
  `locked_until` datetime DEFAULT NULL,
  `last_login_at` datetime DEFAULT NULL,
  `last_login_ip` varchar(45) DEFAULT NULL,
  `password_changed_at` datetime DEFAULT NULL,
  `created_by` int unsigned DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_users_username` (`username`),
  UNIQUE KEY `uq_users_email` (`email`),
  KEY `ix_users_active` (`is_active`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `warehouse_locations`
--

DROP TABLE IF EXISTS `warehouse_locations`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `warehouse_locations` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `warehouse_id` int unsigned NOT NULL,
  `code` varchar(20) NOT NULL,
  `name` varchar(100) NOT NULL,
  `is_active` tinyint(1) NOT NULL DEFAULT '1',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_warehouse_locations` (`warehouse_id`,`code`),
  CONSTRAINT `fk_warehouse_locations_wh` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `warehouses`
--

DROP TABLE IF EXISTS `warehouses`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `warehouses` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `code` varchar(20) NOT NULL,
  `name` varchar(100) NOT NULL,
  `warehouse_type` enum('RAW_MATERIAL','FINISHED_GOODS','GENERAL') NOT NULL DEFAULT 'GENERAL',
  `address` varchar(255) DEFAULT NULL,
  `is_active` tinyint(1) NOT NULL DEFAULT '1',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_warehouses_code` (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping routines for database 'ricemill_pro'
--
/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;

/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;
/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */;
/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
/*!40111 SET SQL_NOTES=@OLD_SQL_NOTES */;

-- Dump completed


-- ---------------------------------------------------------------------------------------------------
-- 2. Reference data
-- ---------------------------------------------------------------------------------------------------
USE `ricemill_pro`;
--

/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!50503 SET NAMES utf8mb4 */;
/*!40103 SET @OLD_TIME_ZONE=@@TIME_ZONE */;
/*!40103 SET TIME_ZONE='+00:00' */;
/*!40014 SET @OLD_UNIQUE_CHECKS=@@UNIQUE_CHECKS, UNIQUE_CHECKS=0 */;
/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;
/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;
/*!40111 SET @OLD_SQL_NOTES=@@SQL_NOTES, SQL_NOTES=0 */;

--
-- Dumping data for table `roles`
--

LOCK TABLES `roles` WRITE;
/*!40000 ALTER TABLE `roles` DISABLE KEYS */;
INSERT INTO `roles` (`id`, `code`, `name`, `description`, `is_system`, `created_at`, `updated_at`) VALUES (1,'SUPER_ADMIN','Super Admin','Full system access, including role and permission management. Always has every permission.',1,'2026-10-26 05:54:54','2026-10-26 05:54:54');
INSERT INTO `roles` (`id`, `code`, `name`, `description`, `is_system`, `created_at`, `updated_at`) VALUES (2,'OWNER','Owner / Business Administrator','Business owner with full operational, financial and user administration access.',1,'2026-10-26 05:54:54','2026-10-26 05:54:54');
INSERT INTO `roles` (`id`, `code`, `name`, `description`, `is_system`, `created_at`, `updated_at`) VALUES (3,'MANAGER','Manager','Mill manager: approvals, production review and all operational reports.',1,'2026-10-26 05:54:54','2026-10-26 05:54:54');
INSERT INTO `roles` (`id`, `code`, `name`, `description`, `is_system`, `created_at`, `updated_at`) VALUES (4,'INVENTORY_OFFICER','Inventory Officer','Receives and transfers stock, performs stock counts.',1,'2026-10-26 05:54:54','2026-10-26 05:54:54');
INSERT INTO `roles` (`id`, `code`, `name`, `description`, `is_system`, `created_at`, `updated_at`) VALUES (5,'PURCHASING_OFFICER','Purchasing Officer','Manages suppliers and palay purchase orders; records deliveries.',1,'2026-10-26 05:54:54','2026-10-26 05:54:54');
INSERT INTO `roles` (`id`, `code`, `name`, `description`, `is_system`, `created_at`, `updated_at`) VALUES (6,'PRODUCTION_OPERATOR','Production Operator','Runs milling batches and records outputs and quality checks.',1,'2026-10-26 05:54:54','2026-10-26 05:54:54');
INSERT INTO `roles` (`id`, `code`, `name`, `description`, `is_system`, `created_at`, `updated_at`) VALUES (7,'CASHIER','Cashier / Sales Staff','Creates sales, issues delivery receipts and collects customer payments.',1,'2026-10-26 05:54:54','2026-10-26 05:54:54');
INSERT INTO `roles` (`id`, `code`, `name`, `description`, `is_system`, `created_at`, `updated_at`) VALUES (8,'ACCOUNTANT','Accountant','Payables, receivables, expenses and financial reports.',1,'2026-10-26 05:54:54','2026-10-26 05:54:54');
INSERT INTO `roles` (`id`, `code`, `name`, `description`, `is_system`, `created_at`, `updated_at`) VALUES (9,'AUDITOR','Auditor / Read-Only','Read-only access to records, reports and the audit trail. Cannot modify transactions.',1,'2026-10-26 05:54:54','2026-10-26 05:54:54');
/*!40000 ALTER TABLE `roles` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Dumping data for table `permissions`
--

LOCK TABLES `permissions` WRITE;
/*!40000 ALTER TABLE `permissions` DISABLE KEYS */;
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (1,'dashboard.view','dashboard','View dashboard metrics');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (2,'users.view','users','View users and login history');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (3,'users.manage','users','Create users, reset passwords, activate/deactivate accounts');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (4,'roles.manage','users','Change role and individual permissions');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (5,'audit.view','audit','View the audit trail');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (6,'settings.view','settings','View system settings');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (7,'settings.manage','settings','Change system settings, warehouses, units and document numbering');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (8,'suppliers.view','suppliers','View suppliers and supplier statements');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (9,'suppliers.manage','suppliers','Create, edit and archive suppliers');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (10,'customers.view','customers','View customers and customer statements');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (11,'customers.manage','customers','Create, edit and archive customers');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (12,'products.view','inventory','View products');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (13,'products.manage','inventory','Create, edit and archive products and prices');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (14,'inventory.view','inventory','View stock balances, batches and the movement ledger');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (15,'inventory.adjust','inventory','Post stock-in/stock-out adjustments (reason required)');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (16,'inventory.transfer','inventory','Transfer stock between warehouses');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (17,'inventory.count','inventory','Create physical stock counts and enter counted quantities');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (18,'inventory.count.post','inventory','Post stock count variances to the ledger');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (19,'purchasing.view','purchasing','View purchase orders');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (20,'purchasing.create','purchasing','Create, edit and submit purchase orders');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (21,'purchasing.approve','purchasing','Approve or reject purchase orders');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (22,'purchasing.close','purchasing','Close or cancel purchase orders');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (23,'receiving.view','receiving','View palay receiving records');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (24,'receiving.create','receiving','Record palay deliveries, weights and quality inspection');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (25,'receiving.confirm','receiving','Confirm receiving (posts inventory and payables)');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (26,'production.view','production','View production batches');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (27,'production.manage','production','Schedule and start production batches, record outputs');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (28,'production.inspect','production','Record production quality checks');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (29,'production.complete','production','Complete production batches (posts inventory)');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (30,'production.review','production','Manager review of batches exceeding loss tolerance');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (31,'production.close','production','Close or cancel production batches');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (32,'sales.view','sales','View quotations, sales orders, invoices and deliveries');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (33,'sales.create','sales','Create quotations and sales orders');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (34,'sales.confirm','sales','Confirm sales orders (reserves stock, issues invoice)');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (35,'sales.deliver','sales','Pack and dispatch deliveries (deducts stock)');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (36,'sales.discount.approve','sales','Authorize discounts above the configured limit');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (37,'sales.cancel','sales','Cancel sales orders that have not been delivered');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (38,'sales.return','sales','Process sales returns and credit notes');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (39,'payments.view','payments','View payments');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (40,'payments.receive','payments','Record customer payments');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (41,'payments.disburse','payments','Record supplier payments and customer refunds');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (42,'payments.void','payments','Void posted payments (reason required)');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (43,'expenses.view','expenses','View expenses');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (44,'expenses.create','expenses','Prepare and submit expense vouchers');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (45,'expenses.approve','expenses','Approve or reject expense vouchers');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (46,'expenses.pay','expenses','Mark approved expenses as paid');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (47,'finance.view','finance','View receivables, payables and financial summaries');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (48,'reports.view','reports','View operational reports');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (49,'reports.financial','reports','View financial reports (profitability, cash flow, aging)');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (50,'reports.export','reports','Export reports to CSV, Excel and PDF');
INSERT INTO `permissions` (`id`, `code`, `module`, `description`) VALUES (51,'reports.audit','reports','View user activity and audit reports');
/*!40000 ALTER TABLE `permissions` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Dumping data for table `role_permissions`
--

LOCK TABLES `role_permissions` WRITE;
/*!40000 ALTER TABLE `role_permissions` DISABLE KEYS */;
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,1);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,1);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,1);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (4,1);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (5,1);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (6,1);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (7,1);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (8,1);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (9,1);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,2);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,2);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,2);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (9,2);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,3);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,3);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,4);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,4);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,5);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,5);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,5);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (9,5);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,6);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,6);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,6);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (9,6);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,7);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,7);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,8);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,8);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,8);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (4,8);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (5,8);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (8,8);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (9,8);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,9);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,9);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,9);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (5,9);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,10);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,10);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,10);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (7,10);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (8,10);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (9,10);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,11);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,11);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,11);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (7,11);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,12);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,12);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,12);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (4,12);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (5,12);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (6,12);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (7,12);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (8,12);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (9,12);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,13);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,13);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,13);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (4,13);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,14);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,14);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,14);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (4,14);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (5,14);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (6,14);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (7,14);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (8,14);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (9,14);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,15);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,15);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,15);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (4,15);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,16);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,16);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,16);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (4,16);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,17);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,17);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,17);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (4,17);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,18);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,18);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,18);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,19);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,19);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,19);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (4,19);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (5,19);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (8,19);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (9,19);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,20);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,20);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,20);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (5,20);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,21);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,21);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,21);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,22);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,22);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,22);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,23);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,23);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,23);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (4,23);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (5,23);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (8,23);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (9,23);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,24);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,24);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,24);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (4,24);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (5,24);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,25);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,25);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,25);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (4,25);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,26);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,26);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,26);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (4,26);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (6,26);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (8,26);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (9,26);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,27);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,27);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,27);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (6,27);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,28);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,28);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,28);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (6,28);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,29);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,29);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,29);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,30);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,30);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,30);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,31);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,31);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,31);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,32);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,32);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,32);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (4,32);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (7,32);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (8,32);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (9,32);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,33);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,33);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,33);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (7,33);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,34);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,34);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,34);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (7,34);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,35);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,35);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,35);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (4,35);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (7,35);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,36);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,36);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,36);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,37);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,37);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,37);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,38);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,38);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,38);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,39);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,39);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,39);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (7,39);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (8,39);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (9,39);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,40);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,40);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,40);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (7,40);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (8,40);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,41);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,41);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,41);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (8,41);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,42);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,42);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,43);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,43);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,43);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (8,43);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (9,43);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,44);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,44);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,44);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (8,44);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,45);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,45);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,45);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (8,45);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,46);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,46);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,46);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (8,46);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,47);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,47);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,47);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (8,47);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (9,47);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,48);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,48);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,48);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (4,48);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (5,48);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (8,48);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (9,48);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,49);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,49);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,49);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (8,49);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (9,49);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,50);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,50);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,50);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (4,50);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (8,50);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (9,50);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (1,51);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (2,51);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (3,51);
INSERT INTO `role_permissions` (`role_id`, `permission_id`) VALUES (9,51);
/*!40000 ALTER TABLE `role_permissions` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Dumping data for table `units_of_measure`
--

LOCK TABLES `units_of_measure` WRITE;
/*!40000 ALTER TABLE `units_of_measure` DISABLE KEYS */;
INSERT INTO `units_of_measure` (`id`, `code`, `name`, `dimension`, `to_base_factor`, `is_active`) VALUES (1,'KG','Kilogram','WEIGHT',1.000000,1);
INSERT INTO `units_of_measure` (`id`, `code`, `name`, `dimension`, `to_base_factor`, `is_active`) VALUES (2,'MT','Metric ton (1,000 kg)','WEIGHT',1000.000000,1);
INSERT INTO `units_of_measure` (`id`, `code`, `name`, `dimension`, `to_base_factor`, `is_active`) VALUES (3,'SACK','Sack (product-specific weight)','WEIGHT',NULL,1);
INSERT INTO `units_of_measure` (`id`, `code`, `name`, `dimension`, `to_base_factor`, `is_active`) VALUES (4,'PCS','Piece','COUNT',1.000000,1);
/*!40000 ALTER TABLE `units_of_measure` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Dumping data for table `product_categories`
--

LOCK TABLES `product_categories` WRITE;
/*!40000 ALTER TABLE `product_categories` DISABLE KEYS */;
INSERT INTO `product_categories` (`id`, `code`, `name`, `category_class`, `description`, `created_at`, `updated_at`) VALUES (1,'PALAY','Palay (paddy rice)','RAW_MATERIAL','Unmilled rough rice purchased from farmers and traders','2026-10-26 05:54:54','2026-10-26 05:54:54');
INSERT INTO `product_categories` (`id`, `code`, `name`, `category_class`, `description`, `created_at`, `updated_at`) VALUES (2,'RAW_OTHER','Other raw materials','RAW_MATERIAL',NULL,'2026-10-26 05:54:54','2026-10-26 05:54:54');
INSERT INTO `product_categories` (`id`, `code`, `name`, `category_class`, `description`, `created_at`, `updated_at`) VALUES (3,'RICE','Milled rice','FINISHED_GOOD','Well-milled / regular-milled rice by variety and grade','2026-10-26 05:54:54','2026-10-26 05:54:54');
INSERT INTO `product_categories` (`id`, `code`, `name`, `category_class`, `description`, `created_at`, `updated_at`) VALUES (4,'BROKEN','Broken rice','BY_PRODUCT','Brokens / binlid','2026-10-26 05:54:54','2026-10-26 05:54:54');
INSERT INTO `product_categories` (`id`, `code`, `name`, `category_class`, `description`, `created_at`, `updated_at`) VALUES (5,'BRAN','Rice bran','BY_PRODUCT','Darak / tiki-tiki','2026-10-26 05:54:54','2026-10-26 05:54:54');
INSERT INTO `product_categories` (`id`, `code`, `name`, `category_class`, `description`, `created_at`, `updated_at`) VALUES (6,'HUSK','Rice husk','BY_PRODUCT','Ipa, sold as fuel or bedding','2026-10-26 05:54:54','2026-10-26 05:54:54');
INSERT INTO `product_categories` (`id`, `code`, `name`, `category_class`, `description`, `created_at`, `updated_at`) VALUES (7,'SACKS','Empty sacks','SUPPLY',NULL,'2026-10-26 05:54:54','2026-10-26 05:54:54');
INSERT INTO `product_categories` (`id`, `code`, `name`, `category_class`, `description`, `created_at`, `updated_at`) VALUES (8,'PACKAGING','Packaging materials','SUPPLY',NULL,'2026-10-26 05:54:54','2026-10-26 05:54:54');
INSERT INTO `product_categories` (`id`, `code`, `name`, `category_class`, `description`, `created_at`, `updated_at`) VALUES (9,'SPARE_PARTS','Spare parts','SUPPLY','Rubber rolls, screens, belts, bearings','2026-10-26 05:54:54','2026-10-26 05:54:54');
INSERT INTO `product_categories` (`id`, `code`, `name`, `category_class`, `description`, `created_at`, `updated_at`) VALUES (10,'MILL_SUPPLIES','Other mill supplies','SUPPLY',NULL,'2026-10-26 05:54:54','2026-10-26 05:54:54');
/*!40000 ALTER TABLE `product_categories` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Dumping data for table `expense_categories`
--

LOCK TABLES `expense_categories` WRITE;
/*!40000 ALTER TABLE `expense_categories` DISABLE KEYS */;
INSERT INTO `expense_categories` (`id`, `code`, `name`, `is_production_cost`, `is_active`) VALUES (1,'ELECTRICITY','Electricity',1,1);
INSERT INTO `expense_categories` (`id`, `code`, `name`, `is_production_cost`, `is_active`) VALUES (2,'FUEL','Fuel',1,1);
INSERT INTO `expense_categories` (`id`, `code`, `name`, `is_production_cost`, `is_active`) VALUES (3,'LABOR','Labor',1,1);
INSERT INTO `expense_categories` (`id`, `code`, `name`, `is_production_cost`, `is_active`) VALUES (4,'MAINTENANCE','Equipment maintenance',1,1);
INSERT INTO `expense_categories` (`id`, `code`, `name`, `is_production_cost`, `is_active`) VALUES (5,'TRANSPORT','Transportation',0,1);
INSERT INTO `expense_categories` (`id`, `code`, `name`, `is_production_cost`, `is_active`) VALUES (6,'PACKAGING','Packaging',0,1);
INSERT INTO `expense_categories` (`id`, `code`, `name`, `is_production_cost`, `is_active`) VALUES (7,'RENT','Rent',0,1);
INSERT INTO `expense_categories` (`id`, `code`, `name`, `is_production_cost`, `is_active`) VALUES (8,'OFFICE','Office supplies',0,1);
INSERT INTO `expense_categories` (`id`, `code`, `name`, `is_production_cost`, `is_active`) VALUES (9,'OTHER','Other operating expenses',0,1);
/*!40000 ALTER TABLE `expense_categories` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Dumping data for table `system_settings`
--

LOCK TABLES `system_settings` WRITE;
/*!40000 ALTER TABLE `system_settings` DISABLE KEYS */;
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('approval.allow_self_approval','false','boolean','approvals','Allow approving own documents','When off, the preparer of a PO or expense cannot approve it.',NULL,NULL,NULL,46,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('approval.expense_threshold','5000','number','approvals','Expense approval threshold (₱)','Expenses at or above this require approval; smaller vouchers are auto-approved on submission.',NULL,0.0000,NULL,45,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('approval.po_threshold','0','number','approvals','PO approval threshold (₱)','Purchase orders with an estimated total at or above this require approval. 0 = every PO.',NULL,0.0000,NULL,44,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('backup.instructions','Run \"npm run db:backup\" daily (see docs/BACKUP_AND_RECOVERY.md). Copy encrypted backups off-site weekly and test a restore monthly.','text','backup','Backup instructions',NULL,NULL,NULL,NULL,53,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('company.address','','text','company','Business address','Printed on receipts, invoices and reports.',NULL,NULL,NULL,2,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('company.email','','string','company','Contact e-mail',NULL,NULL,NULL,NULL,4,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('company.logo','','string','company','Logo file','Managed through the logo upload on this page.',NULL,NULL,NULL,6,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('company.name','My Rice Mill','string','company','Company name','Shown on the sidebar, documents and reports.',NULL,NULL,NULL,1,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('company.phone','','string','company','Contact phone',NULL,NULL,NULL,NULL,3,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('company.tin','','string','company','TIN','Taxpayer Identification Number printed on documents.',NULL,NULL,NULL,5,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('doc.prefix.ADJ','ADJ','string','numbering','Stock adjustment prefix',NULL,NULL,NULL,NULL,23,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('doc.prefix.AP','AP','string','numbering','Supplier bill prefix',NULL,NULL,NULL,NULL,12,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('doc.prefix.CM','CM','string','numbering','Sales return / credit memo prefix',NULL,NULL,NULL,NULL,19,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('doc.prefix.CNT','CNT','string','numbering','Stock count prefix',NULL,NULL,NULL,NULL,25,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('doc.prefix.DR','DR','string','numbering','Delivery receipt prefix',NULL,NULL,NULL,NULL,18,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('doc.prefix.EV','EV','string','numbering','Expense voucher prefix',NULL,NULL,NULL,NULL,22,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('doc.prefix.LOT','LOT','string','numbering','Inventory lot prefix',NULL,NULL,NULL,NULL,14,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('doc.prefix.PB','PB','string','numbering','Production batch prefix',NULL,NULL,NULL,NULL,13,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('doc.prefix.PO','PO','string','numbering','Purchase order prefix',NULL,NULL,NULL,NULL,10,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('doc.prefix.PR','PR','string','numbering','Payment received prefix',NULL,NULL,NULL,NULL,20,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('doc.prefix.PV','PV','string','numbering','Payment voucher prefix',NULL,NULL,NULL,NULL,21,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('doc.prefix.QT','QT','string','numbering','Quotation prefix',NULL,NULL,NULL,NULL,15,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('doc.prefix.RR','RR','string','numbering','Receiving report prefix',NULL,NULL,NULL,NULL,11,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('doc.prefix.SI','SI','string','numbering','Sales invoice prefix',NULL,NULL,NULL,NULL,17,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('doc.prefix.SO','SO','string','numbering','Sales order prefix',NULL,NULL,NULL,NULL,16,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('doc.prefix.TRF','TRF','string','numbering','Stock transfer prefix',NULL,NULL,NULL,NULL,24,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('email.enabled','false','boolean','email','Send e-mail notifications','Requires SMTP_* environment variables. SMTP credentials are never stored in the database.',NULL,NULL,NULL,51,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('email.recipients','','string','email','Alert recipients','Comma-separated e-mail addresses for critical alerts.',NULL,NULL,NULL,52,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('inventory.near_expiry_days','30','number','inventory','Near-expiry warning (days)','Batches expiring within this many days are flagged.',NULL,0.0000,365.0000,26,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('locale.currency','PHP','string','locale','Currency code','ISO 4217 code.',NULL,NULL,NULL,7,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('locale.currency_symbol','₱','string','locale','Currency symbol',NULL,NULL,NULL,NULL,8,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('locale.timezone','Asia/Manila','string','locale','Display timezone','IANA timezone used to display dates. Data is stored in UTC.',NULL,NULL,NULL,9,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('production.byproduct_valuation','SELLING_PRICE','enum','production','By-product valuation','SELLING_PRICE = by-products (bran, husk, broken) valued at their selling price and deducted from batch cost; ZERO = by-products carry no cost.','SELLING_PRICE,ZERO',NULL,NULL,37,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('production.conversion_cost_per_kg','1.50','number','production','Milling conversion cost per kg of palay','Labor, power and overhead assigned to each kg of palay milled (added to input cost).',NULL,0.0000,1000.0000,36,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('production.loss_tolerance_pct','2','number','production','Unexplained loss tolerance (%)','If unexplained loss exceeds this % of input, a manager review is required before completion.',NULL,0.0000,50.0000,34,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('production.min_yield_pct','55','number','production','Minimum expected milling recovery (%)','Batches with total rice recovery below this raise an unusual-loss alert.',NULL,0.0000,100.0000,35,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('receiving.impurity_allowance_pct','1','number','receiving','Impurity allowance (%)','Foreign matter up to this level is not deducted.',NULL,0.0000,20.0000,31,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('receiving.impurity_method','EXCESS_PERCENT','enum','receiving','Impurity deduction method','NONE = no deduction. EXCESS_PERCENT = net x (impurity - allowance)/100. FULL_PERCENT = net x impurity/100.','NONE,EXCESS_PERCENT,FULL_PERCENT',NULL,NULL,32,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('receiving.max_moisture_pct','25','number','receiving','Maximum acceptable moisture (%)','Receipts above this level must be marked FAILED or CONDITIONAL in inspection.',NULL,0.0000,60.0000,33,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('receiving.moisture_factor','1','number','receiving','Moisture deduction multiplier','Multiplies the computed moisture deduction (1 = formula as-is).',NULL,0.0000,5.0000,30,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('receiving.moisture_method','SHRINK','enum','receiving','Moisture deduction method','NONE = no deduction. EXCESS_PERCENT = net x (moisture - standard)/100. SHRINK = net x (moisture - standard)/(100 - standard) (dry-matter equivalent).','NONE,EXCESS_PERCENT,SHRINK',NULL,NULL,29,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('receiving.moisture_standard_pct','14','number','receiving','Standard moisture (%)','Moisture content at which no deduction applies.',NULL,0.0000,40.0000,28,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('reports.max_range_days','731','number','reports','Maximum report/export date range (days)',NULL,NULL,1.0000,3660.0000,50,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('sales.default_terms_days','30','number','sales','Default customer payment terms (days)',NULL,NULL,0.0000,365.0000,39,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('sales.enforce_credit_limit','true','boolean','sales','Enforce customer credit limits',NULL,NULL,NULL,NULL,40,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('sales.max_discount_pct','5','number','sales','Discount limit without authorization (%)','Line discounts above this require the sales.discount.approve permission.',NULL,0.0000,100.0000,38,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('security.lockout_minutes','15','number','security','Lockout duration (minutes)',NULL,NULL,1.0000,1440.0000,49,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('security.max_failed_logins','5','number','security','Failed logins before temporary lock',NULL,NULL,3.0000,20.0000,48,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('security.session_timeout_minutes','30','number','security','Idle session timeout (minutes)',NULL,NULL,5.0000,720.0000,47,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('tax.enabled','false','boolean','tax','Apply sales tax','Off by default: confirm your VAT/percentage-tax registration and whether your products are exempt before enabling.',NULL,NULL,NULL,41,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('tax.name','VAT','string','tax','Tax label',NULL,NULL,NULL,NULL,42,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('tax.rate_pct','12','number','tax','Tax rate (%)','Applied on (subtotal - discounts + delivery charge), exclusive of price.',NULL,0.0000,50.0000,43,NULL,'2026-10-26 05:54:54');
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `value_type`, `category`, `label`, `description`, `options`, `min_value`, `max_value`, `sort_order`, `updated_by`, `updated_at`) VALUES ('units.default_sack_kg','50','number','inventory','Default sack weight (kg)','Pre-filled when creating products. Each product keeps its own sack weight.',NULL,0.1000,200.0000,27,NULL,'2026-10-26 05:54:54');
/*!40000 ALTER TABLE `system_settings` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Dumping data for table `schema_migrations`
--

LOCK TABLES `schema_migrations` WRITE;
/*!40000 ALTER TABLE `schema_migrations` DISABLE KEYS */;
INSERT INTO `schema_migrations` (`name`, `applied_at`) VALUES ('001_auth_and_master_data','2026-10-26 05:54:45');
INSERT INTO `schema_migrations` (`name`, `applied_at`) VALUES ('002_inventory_purchasing','2026-10-26 05:54:48');
INSERT INTO `schema_migrations` (`name`, `applied_at`) VALUES ('003_production_sales_finance','2026-10-26 05:54:53');
INSERT INTO `schema_migrations` (`name`, `applied_at`) VALUES ('004_system_and_audit','2026-10-26 05:54:54');
INSERT INTO `schema_migrations` (`name`, `applied_at`) VALUES ('005_reference_data','2026-10-26 05:54:54');
/*!40000 ALTER TABLE `schema_migrations` ENABLE KEYS */;
UNLOCK TABLES;
/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;

/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;
/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */;
/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
/*!40111 SET SQL_NOTES=@OLD_SQL_NOTES */;

-- Dump completed


-- ---------------------------------------------------------------------------------------------------
-- 3. OPTIONAL: application users and least-privilege grants
--    Replace the passwords, uncomment (select the lines, Ctrl+/), and run. Use the same passwords in .env
--    (MIGRATION_DB_USER/PASSWORD = owner, DB_USER/PASSWORD = app).
-- ---------------------------------------------------------------------------------------------------
-- CREATE USER IF NOT EXISTS 'ricemill_owner'@'localhost' IDENTIFIED BY 'CHANGE-ME-owner';
-- CREATE USER IF NOT EXISTS 'ricemill_owner'@'127.0.0.1' IDENTIFIED BY 'CHANGE-ME-owner';
-- GRANT ALL PRIVILEGES ON `ricemill_pro`.* TO 'ricemill_owner'@'localhost' WITH GRANT OPTION;
-- GRANT ALL PRIVILEGES ON `ricemill_pro`.* TO 'ricemill_owner'@'127.0.0.1' WITH GRANT OPTION;
-- CREATE USER IF NOT EXISTS 'ricemill_app'@'localhost' IDENTIFIED BY 'CHANGE-ME-app';
-- CREATE USER IF NOT EXISTS 'ricemill_app'@'127.0.0.1' IDENTIFIED BY 'CHANGE-ME-app';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`attachments` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT ON `ricemill_pro`.`audit_logs` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`customers` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`deliveries` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`delivery_items` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`document_sequences` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`expense_approvals` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`expense_categories` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`expenses` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`goods_receipt_items` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`goods_receipts` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`idempotency_records` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`inventory_balances` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`inventory_batches` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`inventory_movements` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`invoice_items` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`invoices` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`job_runs` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT ON `ricemill_pro`.`login_attempts` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`notification_reads` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`notifications` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`password_reset_tokens` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`payment_allocations` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`payments` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`permissions` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`product_categories` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`product_uom_conversions` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`production_batches` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`production_inputs` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`production_lines` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`production_outputs` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`production_quality_checks` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`products` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`purchase_order_items` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`purchase_orders` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`quality_inspections` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`rice_varieties` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`role_permissions` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`roles` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`sales_order_items` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`sales_orders` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`sales_return_items` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`sales_returns` TO 'ricemill_app'@'localhost';
-- GRANT SELECT ON `ricemill_pro`.`schema_migrations` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`sessions` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`stock_adjustments` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`stock_count_items` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`stock_counts` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`stock_transfer_items` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`stock_transfers` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`supplier_bills` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`suppliers` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`system_settings` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`units_of_measure` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`user_permissions` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`user_roles` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`users` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`warehouse_locations` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`warehouses` TO 'ricemill_app'@'localhost';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`attachments` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT ON `ricemill_pro`.`audit_logs` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`customers` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`deliveries` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`delivery_items` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`document_sequences` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`expense_approvals` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`expense_categories` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`expenses` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`goods_receipt_items` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`goods_receipts` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`idempotency_records` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`inventory_balances` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`inventory_batches` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`inventory_movements` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`invoice_items` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`invoices` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`job_runs` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT ON `ricemill_pro`.`login_attempts` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`notification_reads` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`notifications` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`password_reset_tokens` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`payment_allocations` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`payments` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`permissions` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`product_categories` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`product_uom_conversions` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`production_batches` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`production_inputs` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`production_lines` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`production_outputs` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`production_quality_checks` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`products` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`purchase_order_items` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`purchase_orders` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`quality_inspections` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`rice_varieties` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`role_permissions` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`roles` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`sales_order_items` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`sales_orders` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`sales_return_items` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`sales_returns` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT ON `ricemill_pro`.`schema_migrations` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`sessions` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`stock_adjustments` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`stock_count_items` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`stock_counts` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`stock_transfer_items` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`stock_transfers` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`supplier_bills` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`suppliers` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`system_settings` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`units_of_measure` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`user_permissions` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`user_roles` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`users` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`warehouse_locations` TO 'ricemill_app'@'127.0.0.1';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON `ricemill_pro`.`warehouses` TO 'ricemill_app'@'127.0.0.1';
