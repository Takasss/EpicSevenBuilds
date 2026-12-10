# Ficha sem fusão de pose

> Na ficha do personagem, herói com rig mostra só o animado; a fusão pose→animado foi removida a pedido do Taka.

Em 31/10/2026 o Taka pediu para tirar a transição da pose parada para o
personagem animado na ficha (aba Personagens): "a imagem está num canto e
quando começa a rodar a animação, ela vai para outro". Agora, com rig, a pose
fica escondida (`builds-arte-sem-pose`), aparece só o aviso de carregamento e o
animado entra direto. A pose só vai à tela em herói sem rig ou quando o rig
falha. O `encaixarNaFusao` e a espera do rig pela pose saíram.

**Why:** o idle não começa no quadro da pose, então qualquer fusão parece um pulo.
**How to apply:** não reintroduzir pose como "segura-lugar" do animado, nem para
encurtar a espera no celular. Relacionado: [imagem-adiada-e-arte-que-pula](imagem-adiada-e-arte-que-pula.md).
