<script setup lang="ts">
import {computed,h,onUnmounted,ref,watch} from 'vue'
import {NButton,NDropdown,useMessage} from 'naive-ui'
import {fetchKnowledgeDocument} from '@/api/knowledge-documents'
import {apiClient} from '@/api/client'
import {t} from '@/composables/i18n'
const props=defineProps<{documentId:string;fileExt:string;previewStatus?:string;inline?:boolean}>()
const emit=defineEmits<{completed:[];queued:[]}>()
const message=useMessage();const busy=ref(false);let timer:ReturnType<typeof setTimeout>|undefined;let generation=0
const supported=computed(()=>['doc','docx','xls','xlsx','ppt','pptx'].includes(props.fileExt.toLowerCase()))
const icon=()=>h('svg',{viewBox:'0 0 24 24',width:16,height:16,fill:'none',stroke:'currentColor','stroke-width':1.7},[h('path',{d:'M20 7v5h-5M4 17v-5h5M5 8a8 8 0 0 1 13-3l2 3M4 16l2 3a8 8 0 0 0 13-3'})])
const options=computed(()=>[{key:'regenerate',label:t('preview.regenerate'),icon,disabled:busy.value}])
function errorText(error:any){return typeof error.response?.data?.detail==='string'?error.response.data.detail:error.message||t('preview.failed')}
async function poll(token:number){
 if(token!==generation)return
 try{const data=await fetchKnowledgeDocument(props.documentId)
  if(token!==generation)return
  if(data.previewStatus==='succeeded'){busy.value=false;emit('completed');message.success(t('preview.regenerated'));return}
  if(data.previewStatus==='failed'){busy.value=false;message.error(props.inline?t('preview.failed'):data.previewError||t('preview.failed'));return}
 }catch{/* Keep the old preview and retry a temporary connection failure. */}
 timer=setTimeout(()=>{void poll(token)},2500)
}
async function regenerate(){
 if(busy.value)return
 busy.value=true;const token=++generation
 try{await apiClient.post(`/api/knowledge/documents/${props.documentId}/retry-preview`, undefined, {timeout:60000});if(token!==generation)return;emit('queued');message.info(t('preview.queued'));void poll(token)}
 catch(error:any){if(token===generation){if(error.response?.status===409){emit('queued');void poll(token)}else{busy.value=false;message.error(props.inline?t('preview.failed'):errorText(error))}}}
}
watch(()=>props.documentId,()=>{generation++;clearTimeout(timer);busy.value=false})
watch(()=>props.previewStatus,status=>{if(['pending','queued','running'].includes(status||'')&&!busy.value){busy.value=true;void poll(++generation)}},{immediate:true})
onUnmounted(()=>{generation++;clearTimeout(timer)})
</script>
<template>
  <n-button v-if="supported && inline" type="primary" secondary :loading="busy" :disabled="busy" @click="regenerate">
    {{ t(busy ? 'preview.regenerating' : 'preview.regenerate') }}
  </n-button>
  <n-dropdown v-else-if="supported" trigger="click" :options="options" @select="regenerate"><n-button size="small" secondary :loading="busy" :disabled="busy" :title="t(busy?'preview.regenerating':'preview.more')" :aria-label="t(busy?'preview.regenerating':'preview.more')"><template #icon><svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></svg></template><span v-if="busy">{{t('preview.regenerating')}}</span></n-button></n-dropdown></template>
