import { IsString, MinLength } from 'class-validator';

export class TrocarSenhaDto {
  @IsString({ message: 'Informe a senha atual.' })
  @MinLength(1, { message: 'Informe a senha atual.' })
  senha_atual: string;

  @IsString({ message: 'Informe a nova senha.' })
  @MinLength(8, { message: 'A nova senha precisa ter pelo menos 8 caracteres.' })
  nova_senha: string;
}
