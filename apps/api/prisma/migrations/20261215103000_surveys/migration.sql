-- CreateEnum
CREATE TYPE "SurveyKind" AS ENUM ('SURVEY', 'POLL');

-- CreateEnum
CREATE TYPE "SurveyAudience" AS ENUM ('ALL', 'DEPARTMENTS', 'USERS', 'ANNOUNCEMENT');

-- CreateEnum
CREATE TYPE "SurveyAnonymity" AS ENUM ('NAMED', 'ANONYMOUS');

-- CreateEnum
CREATE TYPE "SurveyStatus" AS ENUM ('DRAFT', 'OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "SurveyResultsVisibility" AS ENUM ('AUTHOR_ONLY', 'AFTER_RESPONSE', 'AFTER_CLOSE', 'ALWAYS');

-- CreateEnum
CREATE TYPE "SurveyQuestionType" AS ENUM ('SINGLE_CHOICE', 'MULTI_CHOICE', 'TEXT', 'LONG_TEXT', 'SCALE', 'DATE', 'RANKING');

-- CreateTable
CREATE TABLE "surveys" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "kind" "SurveyKind" NOT NULL DEFAULT 'SURVEY',
    "title" VARCHAR(200) NOT NULL,
    "description" VARCHAR(5000),
    "authorId" UUID NOT NULL,
    "audience" "SurveyAudience" NOT NULL DEFAULT 'ALL',
    "audienceDeptIds" UUID[] DEFAULT ARRAY[]::UUID[],
    "audienceUserIds" UUID[] DEFAULT ARRAY[]::UUID[],
    "announcementId" UUID,
    "anonymity" "SurveyAnonymity" NOT NULL DEFAULT 'NAMED',
    "status" "SurveyStatus" NOT NULL DEFAULT 'DRAFT',
    "opensAt" TIMESTAMP(3),
    "closesAt" TIMESTAMP(3),
    "allowEdit" BOOLEAN NOT NULL DEFAULT false,
    "resultsVisibility" "SurveyResultsVisibility" NOT NULL DEFAULT 'AFTER_CLOSE',
    "publishedAt" TIMESTAMP(3),
    "openNotifiedAt" TIMESTAMP(3),
    "reminderSentAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "surveys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "survey_questions" (
    "id" UUID NOT NULL,
    "surveyId" UUID NOT NULL,
    "order" INTEGER NOT NULL,
    "type" "SurveyQuestionType" NOT NULL,
    "title" VARCHAR(500) NOT NULL,
    "description" VARCHAR(2000),
    "required" BOOLEAN NOT NULL DEFAULT false,
    "scaleMin" INTEGER,
    "scaleMax" INTEGER,
    "scaleMinLabel" VARCHAR(50),
    "scaleMaxLabel" VARCHAR(50),
    "allowOther" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "survey_questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "survey_options" (
    "id" UUID NOT NULL,
    "questionId" UUID NOT NULL,
    "order" INTEGER NOT NULL,
    "label" VARCHAR(300) NOT NULL,

    CONSTRAINT "survey_options_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "survey_responses" (
    "id" UUID NOT NULL,
    "surveyId" UUID NOT NULL,
    "respondentId" UUID,
    "submittedAt" TIMESTAMP(3),
    "editedAt" TIMESTAMP(3),

    CONSTRAINT "survey_responses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "survey_answers" (
    "id" UUID NOT NULL,
    "responseId" UUID NOT NULL,
    "questionId" UUID NOT NULL,
    "optionIds" UUID[] DEFAULT ARRAY[]::UUID[],
    "otherText" VARCHAR(500),
    "text" VARCHAR(5000),
    "number" INTEGER,
    "date" DATE,

    CONSTRAINT "survey_answers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "survey_participations" (
    "surveyId" UUID NOT NULL,
    "userId" UUID NOT NULL,

    CONSTRAINT "survey_participations_pkey" PRIMARY KEY ("surveyId","userId")
);

-- CreateIndex
CREATE INDEX "surveys_organizationId_status_closesAt_idx" ON "surveys"("organizationId", "status", "closesAt");

-- CreateIndex
CREATE INDEX "surveys_announcementId_idx" ON "surveys"("announcementId");

-- 통합 검색 인덱스: gin_trgm_ops 를 찾도록 이 세션의 search_path 뒤에 public, extensions 를 덧붙인다 (20261214101000_search_trgm 과 같은 방식)
SELECT set_config('search_path', current_setting('search_path') || ', public, extensions', false);

-- CreateIndex
CREATE INDEX "surveys_title_trgm_idx" ON "surveys" USING GIN ("title" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "survey_questions_surveyId_order_idx" ON "survey_questions"("surveyId", "order");

-- CreateIndex
CREATE INDEX "survey_options_questionId_order_idx" ON "survey_options"("questionId", "order");

-- CreateIndex
CREATE UNIQUE INDEX "survey_responses_surveyId_respondentId_key" ON "survey_responses"("surveyId", "respondentId");

-- CreateIndex
CREATE INDEX "survey_answers_questionId_idx" ON "survey_answers"("questionId");

-- CreateIndex
CREATE UNIQUE INDEX "survey_answers_responseId_questionId_key" ON "survey_answers"("responseId", "questionId");

-- CreateIndex
CREATE INDEX "survey_participations_userId_idx" ON "survey_participations"("userId");

-- AddForeignKey
ALTER TABLE "survey_questions" ADD CONSTRAINT "survey_questions_surveyId_fkey" FOREIGN KEY ("surveyId") REFERENCES "surveys"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "survey_options" ADD CONSTRAINT "survey_options_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "survey_questions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "survey_responses" ADD CONSTRAINT "survey_responses_surveyId_fkey" FOREIGN KEY ("surveyId") REFERENCES "surveys"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "survey_answers" ADD CONSTRAINT "survey_answers_responseId_fkey" FOREIGN KEY ("responseId") REFERENCES "survey_responses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "survey_answers" ADD CONSTRAINT "survey_answers_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "survey_questions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "survey_participations" ADD CONSTRAINT "survey_participations_surveyId_fkey" FOREIGN KEY ("surveyId") REFERENCES "surveys"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- 익명 설문 보호(데이터베이스 수준): 익명 설문의 응답 행에는 응답자·제출 시각을 저장할 수 없다
CREATE OR REPLACE FUNCTION "survey_responses_anonymity_guard"() RETURNS trigger AS $$
BEGIN
  IF (NEW."respondentId" IS NOT NULL OR NEW."submittedAt" IS NOT NULL OR NEW."editedAt" IS NOT NULL)
     AND EXISTS (SELECT 1 FROM "surveys" s WHERE s."id" = NEW."surveyId" AND s."anonymity" = 'ANONYMOUS') THEN
    RAISE EXCEPTION 'anonymous survey responses must not carry respondent or timestamps';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path FROM CURRENT;

CREATE TRIGGER "survey_responses_anonymity_guard"
  BEFORE INSERT OR UPDATE ON "survey_responses"
  FOR EACH ROW EXECUTE FUNCTION "survey_responses_anonymity_guard"();

-- 권한 카탈로그 + 기본 역할 부여 (이미 있으면 건너뜀)
INSERT INTO "permissions" ("id", "key", "module", "label", "sensitive", "updatedAt") VALUES
  (gen_random_uuid(), 'surveys.read', 'surveys', '설문·투표 열람·응답', false, now()),
  (gen_random_uuid(), 'surveys.create', 'surveys', '설문·투표 만들기', false, now())
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("id", "roleId", "permissionId")
SELECT gen_random_uuid(), r."id", p."id"
FROM "roles" r
JOIN "permissions" p ON (p."key" = 'surveys.read' AND r."key" IN ('OWNER', 'EXECUTIVE', 'MANAGER', 'EMPLOYEE', 'GUEST'))
                     OR (p."key" = 'surveys.create' AND r."key" IN ('OWNER', 'EXECUTIVE', 'MANAGER'))
WHERE r."isSystem" = true
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
