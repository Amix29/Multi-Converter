<script lang="ts">
  import macIcon from "../../../src-tauri/icons/macos.png";
  import logo from "../../styles/theme/assets/logo.svg";
</script>

{#if import.meta.env.MC_MACOS}
  <img class="macos-mark" src={macIcon} alt="" />
{:else}
  <img class="standard-mark" src={logo} alt="" />
{/if}
