// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Ajan stratejisi: her adımda başın (head) dört komşusuna bakıp bir yön seçer.
/// around[d]: 0 = boş, 1-4 = o takımın toprağı (takım+1), 254 = rakip üs, 255 = harita dışı.
/// Yönler: 0 yukarı, 1 sağ, 2 aşağı, 3 sol. 4 ve üstü = dur.
/// Bu bir view fonksiyon; PixelWar onu sınırlı gas ile çağırır ve sonucu kurallara göre uygular.
interface IAgentStrategy {
    function step(uint16 head, uint8 team, uint8[4] calldata around, uint8 lastDir, uint256 seed) external view returns (uint8 dir);
}
