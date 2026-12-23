#pragma once
// Entra antes do ImGui em todos os ficheiros. Por omissão, uma verificação falhada do ImGui fecha o jogo; aqui só fica no log.
#ifdef __cplusplus
void window_problem(const char* what);
#define IM_ASSERT(_EXPR) ((_EXPR) ? (void)0 : window_problem(#_EXPR))
#endif
