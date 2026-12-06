-- LoanLens database schema (MySQL)
-- OPTIONAL: main.py creates any missing table automatically on start.
-- Use this file to create the tables manually, or to show the design in your report.

CREATE DATABASE IF NOT EXISTS loanlens;
USE loanlens;

-- 1. Active loans (approved by a manager). The Risk page works on this table.
CREATE TABLE IF NOT EXISTS applicants (
    bank_account              VARCHAR(18)  NOT NULL,          -- primary key: identifies each customer
    name                      VARCHAR(120),
    age                       INT,
    education                 VARCHAR(30),
    employment_type           VARCHAR(30),
    marital_status            VARCHAR(30),
    dependents                INT,
    income                    DOUBLE,
    cibil_score               INT,
    months_employed           INT,
    num_credit_lines          INT,
    interest_rate             DOUBLE,                         -- set by the system (18% new / 10% returning)
    dti_ratio                 DOUBLE,
    loan_amount               DOUBLE,
    loan_term                 INT,                            -- months
    loan_purpose              VARCHAR(30),
    residential_assets_value  DOUBLE,
    commercial_assets_value   DOUBLE,
    luxury_assets_value       DOUBLE,
    bank_asset_value          DOUBLE,
    has_mortgage              VARCHAR(3),
    has_cosigner              VARCHAR(3),
    risk_level                VARCHAR(10),                    -- low / medium / high (NULL until analysed)
    risk_probability          DOUBLE,
    risk_description          VARCHAR(255),
    created_at                DATETIME,
    PRIMARY KEY (bank_account)
);

-- 2. Model-approved applications waiting for the manager's decision.
CREATE TABLE IF NOT EXISTS pending_applications (
    bank_account              VARCHAR(18)  NOT NULL,
    name                      VARCHAR(120),
    age                       INT,
    education                 VARCHAR(30),
    employment_type           VARCHAR(30),
    marital_status            VARCHAR(30),
    dependents                INT,
    income                    DOUBLE,
    cibil_score               INT,
    months_employed           INT,
    num_credit_lines          INT,
    interest_rate             DOUBLE,
    dti_ratio                 DOUBLE,
    loan_amount               DOUBLE,
    loan_term                 INT,
    loan_purpose              VARCHAR(30),
    residential_assets_value  DOUBLE,
    commercial_assets_value   DOUBLE,
    luxury_assets_value       DOUBLE,
    bank_asset_value          DOUBLE,
    has_mortgage              VARCHAR(3),
    has_cosigner              VARCHAR(3),
    risk_level                VARCHAR(10),
    risk_probability          DOUBLE,
    risk_description          VARCHAR(255),
    approval_probability      DOUBLE,                         -- approval model result
    submitted_at              DATETIME,
    PRIMARY KEY (bank_account)
);

-- 3. Bank manager login accounts (passwords are stored hashed).
CREATE TABLE IF NOT EXISTS managers (
    id               INT          NOT NULL AUTO_INCREMENT,
    name             VARCHAR(120) NOT NULL,
    username         VARCHAR(50)  NOT NULL UNIQUE,
    password_hash    VARCHAR(255) NOT NULL,
    failed_attempts  INT          DEFAULT 0,                  -- wrong passwords in a row
    locked_until     DATETIME     NULL,                       -- temporary lockout
    created_at       DATETIME,
    PRIMARY KEY (id)
);

-- 4. Every approve / reject decision made by a manager.
CREATE TABLE IF NOT EXISTS decision_log (
    id                    INT          NOT NULL AUTO_INCREMENT,
    bank_account          VARCHAR(18),
    name                  VARCHAR(120),
    loan_amount           DOUBLE,
    decision              VARCHAR(10),                        -- approved / rejected
    approval_probability  DOUBLE,
    risk_level            VARCHAR(10),
    reason                VARCHAR(255),
    decided_by            VARCHAR(50),
    decided_at            DATETIME,
    PRIMARY KEY (id),
    INDEX idx_decision_account (bank_account)
);

-- 5. Customers who finished a loan. loans_repaid increases each time they finish another.
--    They get the lower interest rate (10%) on their next application.
CREATE TABLE IF NOT EXISTS previous_customers (
    bank_account     VARCHAR(18)  NOT NULL,
    name             VARCHAR(120),
    loans_repaid     INT          DEFAULT 1,
    first_repaid_at  DATETIME,
    last_repaid_at   DATETIME,
    PRIMARY KEY (bank_account)
);
