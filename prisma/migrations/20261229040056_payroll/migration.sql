-- CreateEnum
CREATE TYPE "TaxMode" AS ENUM ('STANDARD', 'NONE', 'FLAT');

-- CreateEnum
CREATE TYPE "RunStatus" AS ENUM ('DRAFT', 'FINAL');

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "payrollCurrency" TEXT NOT NULL DEFAULT 'EGP',
ADD COLUMN     "payrollFlatRate" DECIMAL(6,4),
ADD COLUMN     "payrollTaxMode" "TaxMode" NOT NULL DEFAULT 'STANDARD';

-- CreateTable
CREATE TABLE "SalaryTaxRateSet" (
    "id" TEXT NOT NULL,
    "jurisdiction" TEXT NOT NULL DEFAULT 'EG',
    "label" TEXT NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'EGP',
    "personalExemption" DECIMAL(12,2) NOT NULL,
    "roundingTo" INTEGER NOT NULL DEFAULT 10,
    "columns" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SalaryTaxRateSet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SocialInsuranceRateSet" (
    "id" TEXT NOT NULL,
    "jurisdiction" TEXT NOT NULL DEFAULT 'EG',
    "label" TEXT NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'EGP',
    "employeeRate" DECIMAL(6,4) NOT NULL,
    "employerRate" DECIMAL(6,4) NOT NULL,
    "monthlyWageFloor" DECIMAL(12,2) NOT NULL,
    "monthlyWageCeiling" DECIMAL(12,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SocialInsuranceRateSet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalaryAccount" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "monthlyGross" DECIMAL(12,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'EGP',
    "effectiveFrom" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SalaryAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollRun" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "status" "RunStatus" NOT NULL DEFAULT 'DRAFT',
    "currency" TEXT NOT NULL DEFAULT 'EGP',
    "taxRateSetId" TEXT,
    "insuranceRateSetId" TEXT,
    "taxMode" "TaxMode" NOT NULL DEFAULT 'STANDARD',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PayrollRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollLine" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "gross" DECIMAL(12,2) NOT NULL,
    "bonus" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "unpaidDays" INTEGER NOT NULL DEFAULT 0,
    "unpaidDeduction" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "employeeInsurance" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "employerInsurance" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "taxableAnnual" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "incomeTaxAnnual" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "incomeTax" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "net" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "employerCost" DECIMAL(12,2) NOT NULL DEFAULT 0,

    CONSTRAINT "PayrollLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SalaryTaxRateSet_jurisdiction_effectiveFrom_key" ON "SalaryTaxRateSet"("jurisdiction", "effectiveFrom");

-- CreateIndex
CREATE UNIQUE INDEX "SocialInsuranceRateSet_jurisdiction_effectiveFrom_key" ON "SocialInsuranceRateSet"("jurisdiction", "effectiveFrom");

-- CreateIndex
CREATE INDEX "SalaryAccount_tenantId_userId_idx" ON "SalaryAccount"("tenantId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "SalaryAccount_tenantId_userId_effectiveFrom_key" ON "SalaryAccount"("tenantId", "userId", "effectiveFrom");

-- CreateIndex
CREATE UNIQUE INDEX "PayrollRun_tenantId_month_key" ON "PayrollRun"("tenantId", "month");

-- CreateIndex
CREATE UNIQUE INDEX "PayrollLine_runId_userId_key" ON "PayrollLine"("runId", "userId");

-- AddForeignKey
ALTER TABLE "SalaryAccount" ADD CONSTRAINT "SalaryAccount_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalaryAccount" ADD CONSTRAINT "SalaryAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollRun" ADD CONSTRAINT "PayrollRun_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollLine" ADD CONSTRAINT "PayrollLine_runId_fkey" FOREIGN KEY ("runId") REFERENCES "PayrollRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollLine" ADD CONSTRAINT "PayrollLine_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
