-- AlterTable: Add official NSE consolidated demand sub-buckets and anchor metadata to IpoListing
ALTER TABLE "IpoListing"
  ADD COLUMN "bNiiSub" DOUBLE PRECISION,
  ADD COLUMN "sNiiSub" DOUBLE PRECISION,
  ADD COLUMN "qibMfSharePct" DOUBLE PRECISION,
  ADD COLUMN "qibDfiSharePct" DOUBLE PRECISION,
  ADD COLUMN "hasAnchor" BOOLEAN,
  ADD COLUMN "anchorSizeCr" DOUBLE PRECISION;
