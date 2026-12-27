import { MigrationInterface, QueryRunner } from "typeorm";

export class AddUserSenhaAlteradaEm1798500000000 implements MigrationInterface {
    name = 'AddUserSenhaAlteradaEm1798500000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        // Token emitido antes desta data é recusado (ver SessaoService).
        // null = senha nunca trocada desde esta migration, nada muda.
        await queryRunner.query(`ALTER TABLE "users" ADD "senha_alterada_em" TIMESTAMP WITH TIME ZONE`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "senha_alterada_em"`);
    }

}
