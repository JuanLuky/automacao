import { MigrationInterface, QueryRunner } from "typeorm";

export class ConversaAbertaUnicaEIndices1798700000000 implements MigrationInterface {
    name = 'ConversaAbertaUnicaEIndices1798700000000'

    // Falha sem alterar nada se já houver dois atendimentos abertos do mesmo
    // telefone: finalizar um deles no painel e rodar de novo.
    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE UNIQUE INDEX "UQ_conversations_telefone_aberta" ON "conversations" ("telefone") WHERE "status" <> 'finalizado'`);
        await queryRunner.query(`CREATE INDEX "IDX_messages_conversation_criado_em" ON "messages" ("conversation_id", "criado_em")`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "IDX_messages_conversation_criado_em"`);
        await queryRunner.query(`DROP INDEX "UQ_conversations_telefone_aberta"`);
    }

}
