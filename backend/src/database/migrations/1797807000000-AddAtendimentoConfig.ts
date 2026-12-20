import { MigrationInterface, QueryRunner } from "typeorm";

export class AddAtendimentoConfig1797807000000 implements MigrationInterface {
    name = 'AddAtendimentoConfig1797807000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        // Como o cliente é recebido no WhatsApp (editável em /departamentos,
        // só admin): menu de setores (padrão) ou atendimento único com uma
        // mensagem de boas-vindas só. Singleton, mesmo padrão de
        // "auto_messages". Os textos do menu e da confirmação eram fixos no
        // workflow do n8n até aqui.
        await queryRunner.query(`CREATE TABLE "atendimento_config" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "modo" character varying(20) NOT NULL DEFAULT 'setores', "departamento_unico_id" uuid, "mensagem_boas_vindas" text NOT NULL, "mensagem_menu" text NOT NULL, "mensagem_confirmacao_setor" text NOT NULL, "atualizado_em" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_atendimento_config" PRIMARY KEY ("id"))`);
        await queryRunner.query(`ALTER TABLE "atendimento_config" ADD CONSTRAINT "FK_atendimento_config_departamento_unico" FOREIGN KEY ("departamento_unico_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "atendimento_config" DROP CONSTRAINT "FK_atendimento_config_departamento_unico"`);
        await queryRunner.query(`DROP TABLE "atendimento_config"`);
    }

}
